import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { assistantTextPart, type ChatMessage, toChatMessages } from '@/lib/chat-messages'
import { createClientSessionState } from '@/lib/chat-runtime'
import {
  $activeSessionId,
  $awaitingResponse,
  $busy,
  $contextSuggestions,
  $currentCwd,
  $currentModel,
  $currentProvider,
  $freshDraftReady,
  $gatewayState,
  $messages,
  $resumeExhaustedSessionId,
  $selectedStoredSessionId,
  $sessions
} from '@/store/session'
import { $sessionStates, publishSessionState } from '@/store/session-states'

const threadRenderCount = vi.hoisted(() => ({ current: 0 }))

vi.mock('@/components/assistant-ui/thread', async () => {
  const React = await import('react')

  return {
    Thread: ({ loading }: { loading?: string }) => {
      threadRenderCount.current += 1

      return React.createElement('div', { 'data-testid': 'thread', 'data-loading': loading })
    }
  }
})

vi.mock('@/components/Backdrop', async () => {
  const React = await import('react')

  return { Backdrop: () => React.createElement('div', { 'data-testid': 'backdrop' }) }
})

vi.mock('@/components/prompt-overlays', () => ({ PromptOverlays: () => null }))
vi.mock('@/components/chat/vibe-hearts', () => ({ COMPOSER_HEART_CONFIG: {}, HeartField: () => null }))
vi.mock('@/lib/model-options', () => ({
  currentModelCapabilities: () => undefined,
  modelOptionsQueryKey: (...parts: unknown[]) => ['model-options', ...parts],
  requestModelOptions: vi.fn(async () => ({ models: [] }))
}))
vi.mock('./chat-drop-overlay', () => ({ ChatDropOverlay: () => null }))
vi.mock('./chat-switch-indicator', () => ({ ChatSwitchIndicator: () => null }))
vi.mock('./composer', async () => {
  const React = await import('react')

  return {
    ChatBar: () => React.createElement('input', { 'aria-label': 'Draft' }),
    ChatBarFallback: () => null
  }
})
vi.mock('./hooks/use-file-drop-zone', () => ({
  useFileDropZone: () => ({ dragKind: null, dropHandlers: {} })
}))
vi.mock('./sidebar/session-actions-menu', async () => {
  const React = await import('react')

  return {
    SessionActionsMenu: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'session-actions-menu' }, children)
  }
})

const { ChatView } = await import('./index')

function assistantMessage(id: string, text: string): ChatMessage {
  return {
    id,
    parts: [assistantTextPart(text)],
    role: 'assistant'
  }
}

function chatProps() {
  return {
    gateway: null,
    onAddContextRef: vi.fn(),
    onAddUrl: vi.fn(),
    onAttachDroppedItems: vi.fn(),
    onAttachImageBlob: vi.fn(),
    onBranchInNewChat: vi.fn(),
    onCancel: vi.fn(),
    onDeleteSelectedSession: vi.fn(),
    onEdit: vi.fn(),
    onPasteClipboardImage: vi.fn(),
    onPickFiles: vi.fn(),
    onPickFolders: vi.fn(),
    onPickImages: vi.fn(),
    onReload: vi.fn(),
    onRemoveAttachment: vi.fn(),
    onRetryResume: vi.fn(),
    onSteer: vi.fn(),
    onSubmit: vi.fn(),
    onThreadMessagesChange: vi.fn(),
    onToggleSelectedPin: vi.fn(),
    onTranscribeAudio: vi.fn()
  }
}

describe('ChatView render isolation', () => {
  beforeEach(() => {
    threadRenderCount.current = 0
    $sessionStates.set({})
    $activeSessionId.set('runtime-1')
    $awaitingResponse.set(false)
    $busy.set(false)
    $contextSuggestions.set([])
    $currentCwd.set('/work')
    $currentModel.set('test-model')
    $currentProvider.set('test-provider')
    $freshDraftReady.set(false)
    $resumeExhaustedSessionId.set(null)
    $gatewayState.set('closed')
    $messages.set([assistantMessage('assistant-1', 'Stable historical answer')])
    $selectedStoredSessionId.set('stored-1')
    $sessions.set([{ id: 'stored-1', message_count: 1, title: 'Stable chat' } as never])
  })

  afterEach(() => {
    cleanup()
    $sessionStates.set({})
    vi.restoreAllMocks()
    $activeSessionId.set(null)
    $awaitingResponse.set(false)
    $busy.set(false)
    $contextSuggestions.set([])
    $currentCwd.set('')
    $currentModel.set('')
    $currentProvider.set('')
    $freshDraftReady.set(false)
    $resumeExhaustedSessionId.set(null)
    $gatewayState.set('idle')
    $messages.set([])
    $selectedStoredSessionId.set(null)
    $sessions.set([])
  })

  it('keeps a settled new draft usable when a model-switch notice makes the list report history', () => {
    const draft = createClientSessionState('stored-1')

    publishSessionState('runtime-1', draft)
    $messages.set([])
    $sessions.set([{ id: 'stored-1', message_count: 0 } as never])

    const props = chatProps()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    function Harness() {
      const navigate = useNavigate()

      return (
        <>
          <button onClick={() => navigate('/stored-2')} type="button">
            Leave
          </button>
          <button onClick={() => navigate('/stored-1')} type="button">
            Return
          </button>
          <ChatView {...props} />
        </>
      )
    }

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/stored-1']}>
          <Harness />
        </MemoryRouter>
      </QueryClientProvider>
    )

    const loading = () => screen.getByTestId('thread').getAttribute('data-loading')
    const input = screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement

    expect(loading()).toBeNull()
    fireEvent.change(input, { target: { value: 'Unsent question' } })
    act(() => input.focus())

    // The model update reaches the live view without a transcript row. The
    // following session-list refresh includes the persisted model-switch notice.
    const notice = {
      id: 1,
      role: 'user' as const,
      content: '[System: The active model for this chat has changed to next-model via provider next-provider.]',
      display_kind: 'model_switch' as const,
      timestamp: 1_700_000_000
    }

    act(() => {
      publishSessionState('runtime-1', { ...draft, model: 'next-model', provider: 'next-provider' })
      $sessions.set([{ id: 'stored-1', message_count: 1 } as never])
    })

    expect($sessionStates.get()['runtime-1'].messages).toEqual([])
    expect(loading()).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
    expect(input.value).toBe('Unsent question')
    expect(input.ownerDocument.activeElement).toBe(input)

    // A new visit must still hydrate: the prior settled route is not a licence
    // to show an unproven empty warm cache when navigating away and back.
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(loading()).toBe('session')
    fireEvent.click(screen.getByRole('button', { name: 'Return' }))
    expect(loading()).toBe('session')

    act(() => publishSessionState('runtime-1', { ...draft, messages: toChatMessages([notice]) }))
    // This upstream represents model-switch notices by role and display text,
    // not the later systemNotice flag. Keep the notice content assertion exact.
    expect($sessionStates.get()['runtime-1'].messages[0]).toMatchObject({
      role: 'system',
      parts: [{ type: 'text', text: 'model changed' }]
    })
    expect(loading()).toBeNull()
  })

  it('requires history again after the settled route loses or rebinds its runtime', () => {
    const draft = createClientSessionState('stored-1')

    publishSessionState('runtime-1', draft)
    $messages.set([])
    $sessions.set([{ id: 'stored-1', message_count: 0 } as never])

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/stored-1']}>
          <ChatView {...chatProps()} />
        </MemoryRouter>
      </QueryClientProvider>
    )

    const loading = () => screen.getByTestId('thread').getAttribute('data-loading')

    expect(loading()).toBeNull()

    // The exhausted error overlay is not successful settlement. Clearing it
    // must not bypass the history read even if the old runtime still exists.
    act(() => {
      $resumeExhaustedSessionId.set('stored-1')
      $sessions.set([{ id: 'stored-1', message_count: 2 } as never])
    })
    expect(loading()).toBeNull()
    act(() => $resumeExhaustedSessionId.set(null))
    expect(loading()).toBe('session')

    act(() => {
      $activeSessionId.set(null)
      $sessions.set([{ id: 'stored-1', message_count: 2 } as never])
    })
    expect(loading()).toBe('session')

    act(() => {
      publishSessionState('runtime-2', draft)
      $activeSessionId.set('runtime-2')
    })
    expect(loading()).toBe('session')

    act(() =>
      publishSessionState('runtime-2', {
        ...draft,
        messages: [assistantMessage('history', 'Persisted answer')]
      })
    )
    expect(loading()).toBeNull()
  })

  it('does not re-render chat history when an unrelated parent idle tick updates', () => {
    const props = chatProps()

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    })

    function ParentTickHarness() {
      const [tick, setTick] = useState(0)

      return (
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/stored-1']}>
            <button onClick={() => setTick(value => value + 1)} type="button">
              parent tick {tick}
            </button>
            <ChatView {...props} />
          </MemoryRouter>
        </QueryClientProvider>
      )
    }

    render(<ParentTickHarness />)

    expect(screen.getByTestId('thread')).toBeTruthy()
    expect(threadRenderCount.current).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: /parent tick/i }))

    // memo(ChatView) with stable props must absorb the parent's idle tick —
    // the transcript (Thread) must not re-render. This is PR #38470's contract.
    expect(threadRenderCount.current).toBe(1)
  })
})
