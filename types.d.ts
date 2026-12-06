// Global type augmentations for the LCARS interface.
// These types are used only by TypeScript's checkJs; they do not affect runtime.

interface Window {
  /** Injected by the bridge; tells the SPA whether it is managed/proxied. */
  __HERMES_UI__?: { backend: string; managed: boolean }
  /** Used by screenshot/demo harness to force offline demo mode. */
  __HERMES_UI_DEMO__?: boolean
  /** Direct mode only: a dashboard session token exposed by a static host. */
  __HERMES_SESSION_TOKEN__?: string
  SpeechRecognition?: typeof SpeechRecognition
  webkitSpeechRecognition?: typeof SpeechRecognition
}

interface SpeechRecognitionEvent extends Event {
  resultIndex: number
  results: SpeechRecognitionResultList
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string
}
