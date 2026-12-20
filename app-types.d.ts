// Types for the LCARS SPA state and backend payloads.
// Used only by TypeScript's checkJs; no runtime effect.

interface BootstrapConfig {
  backend: string
  managed: boolean
  /** Whether the bridge can show a file in the host's own file manager. */
  fileOpen?: boolean
  /** What that file manager is called on the host: Finder / Explorer / Files. */
  opener?: string
}

interface HermesStatus {
  version?: string
  release_date?: string
  overall?: string
  gateway_running?: boolean
  gateway_state?: string
  gateway_pid?: number
  gateway_mode?: string
  active_agents?: number
  active_sessions?: number
  profiles?: string[]
  hermes_home?: string
  connection?: string
  gateway_platforms?: Record<string, { state?: string; error_message?: string | null }>
  disk?: { used_percent: number; free_mb: number; pressure: string }
  auth_required?: boolean
}

interface Session {
  id: string
  title?: string
  preview?: string
  started_at?: number
  message_count?: number
  source?: string
}

interface Message {
  role: 'user' | 'assistant' | 'system' | 'tool'
  text?: string
  reasoning?: string
  ts?: number
  status?: string
  name?: string
  /** Replay guard: position in `text` up to which re-sent delta chunks are consumed. */
  replayPos?: number
}

interface ToolCard {
  id: string
  name: string
  context?: string
  args?: any
  argsText?: string
  status: 'run' | 'done' | 'err'
  result?: any
  resultText?: string
  summary?: string
  duration?: number
  diff?: string
  startedAt?: number
  ts?: number
}

interface Attachment {
  id: string
  kind: 'image' | 'file'
  name: string
  path?: string
  appendText: string
}

interface FeedItem {
  t: string
  kind: string
  text: string
}

interface UsageSummary {
  context_tokens?: number
  context_length?: number
  input_tokens?: number
  output_tokens?: number
  api_calls?: number
  context_used?: number
  context_max?: number
  context_percent?: number
  input?: number
  output?: number
  calls?: number
  usage?: UsageSummary
}

interface ModelProvider {
  slug: string
  name?: string
  is_current?: boolean
  authenticated?: boolean
  models: string[]
  featured_models?: string[]
}

interface ModelOptions {
  providers?: ModelProvider[]
  model?: string
  provider?: string
}

interface SessionInfo {
  model?: string
  provider?: string
}

interface SessionResume {
  session_id: string
  resumed?: string
  info?: SessionInfo
  messages?: any[]
}

type PendingRequest = {
  scrim: HTMLElement
}

interface FsEntry {
  name: string
  path: string
  is_directory: boolean
  size: number | null
  mtime: number | null
  mime_type: string | null
  broken_link?: boolean
}

interface FilePreview {
  name: string
  path: string
  mime: string
  size: number
  dataUrl: string
}

/** A file a reply announced (a `MEDIA:`/`@file:` reference), rendered as a chip. */
interface DeliveredFile {
  name: string
  path: string
  mime?: string
}
