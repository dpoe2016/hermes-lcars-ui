// demo.js — synthetic data for the public screenshots / offline preview.
// Activated with ?demo=1 (or window.__HERMES_UI_DEMO__=true). No network is used.

export const DEMO = {
  status: {
    version: '0.23.6',
    release_date: '2026.9.24',
    overall: 'ok',
    gateway_running: true,
    gateway_state: 'running',
    gateway_pid: 4242,
    gateway_mode: 'single',
    active_agents: 0,
    active_sessions: 1,
    profiles: ['default'],
    hermes_home: '/home/operator/.hermes',
    disk: { used_percent: 41.5, free_mb: 512400, pressure: 'ok' },
  },
  session: { runtimeId: 'demo01', storedId: '20261206_101500_demo', model: 'hermes-3-llama-3.1-70b' },
  sessions: [
    { id: '20261210_091500_demo', title: 'Reconcile the antimatter injector logs', preview: 'Cross-check injector throughput against the maintenance window.', started_at: 1796999700, message_count: 12, source: 'tablet' },
    { id: '20261206_101500_demo', title: 'Plot a course for the Deneb system', preview: 'Compute a safe warp trajectory avoiding the asteroid belt.', started_at: 1796556900, message_count: 18, source: 'desktop' },
    { id: '20261205_180200_demo', title: 'Diagnose the port nacelle fluctuation', preview: 'The starboard nacelle shows intermittent power dips.', started_at: 1796467320, message_count: 26, source: 'desktop' },
    { id: '20261204_093000_demo', title: 'Summarise the xenolinguistics briefing', preview: 'Condense the latest first-contact protocol notes.', started_at: 1796386200, message_count: 9, source: 'desktop' },
    { id: '20261203_141000_demo', title: 'Draft a duty roster for gamma shift', preview: 'Balance the roster across engineering and sciences.', started_at: 1796307000, message_count: 14, source: 'voice' },
    { id: '20261201_112000_demo', title: 'Review the latest star chart updates', preview: 'Flag cartographic changes near the neutral zone.', started_at: 1796121600, message_count: 21, source: 'desktop' },
    { id: '20261128_201500_demo', preview: 'Draft the away-team brief for the Tholian observer exchange.', started_at: 1795865700, message_count: 11, source: 'voice' },
  ],
  providers: [
    { slug: 'hermes', name: 'Hermes', is_current: true, authenticated: true, models: ['hermes-3-llama-3.1-70b', 'hermes-3-llama-3.1-8b'], featured_models: ['hermes-3-llama-3.1-70b'] },
    { slug: 'anthropic', name: 'Anthropic', is_current: false, authenticated: true, models: ['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-5'], featured_models: ['claude-sonnet-5'] },
    { slug: 'openai', name: 'OpenAI', is_current: false, authenticated: true, models: ['gpt-5', 'gpt-5-mini', 'o5'], featured_models: ['gpt-5'] },
    { slug: 'ollama', name: 'Ollama (local)', is_current: false, authenticated: true, models: ['llama3.1:70b', 'qwen3:32b', 'gemma3:27b'], featured_models: ['llama3.1:70b'] },
    { slug: 'moa', name: 'Mixture of Agents', is_current: false, authenticated: true, models: ['default'], featured_models: [] },
  ],
  messages: [
    { role: 'user', text: 'Plot a course for the Deneb system and brief me on the travel time.', ts: 1796556910 },
    {
      role: 'assistant', ts: 1796556920,
      reasoning: "The operator wants a course to Deneb plus a travel-time estimate. I'll consult the navigation database and the warp speed tables.",
      text: "Course plotted to **Deneb** (Alpha Cygni), bearing 317 mark 12.\n\n- Distance: **1,614 light years**\n- Recommended: **warp 8.4** cruise, warp 9.2 through the open corridor\n- Estimated transit: **6 days, 4 hours** at sustained warp 8.4\n\nI routed us around the Tzenkethi exclusion zone and logged two resupply stops.\n\nDelivered files:\nMEDIA:library/reports/status-report.md\nMEDIA:library/flight-manual.pdf",
    },
    { role: 'user', text: 'Acknowledge receipt of the status report.', ts: 1796556930 },
    {
      role: 'assistant', ts: 1796556940,
      text: 'Status report received and filed. All systems nominal — warp core holding at 92% efficiency.',
    },
  ],
  tools: [
    { id: 't1', name: 'navigation_plot', context: 'Deneb', args: { destination: 'Deneb', avoid: ['Tzenkethi exclusion zone'] }, status: 'done', duration: 1.2, result: { bearing: '317 mark 12', distance_ly: 1614, corridor: 'open' } },
    { id: 't2', name: 'warp_tables', context: 'cruise', args: { distance_ly: 1614, max_warp: 9.2 }, status: 'done', duration: 0.4, result: { warp: 8.4, transit_days: 6.17 } },
  ],
  feed: [
    { t: '10:15:00', kind: 'ready', text: 'Gateway ready · protocol online' },
    { t: '10:15:01', kind: 'reasoning', text: "The operator wants a course to Deneb plus a travel-time estimate. I'll consult the navigation database and the warp speed tables." },
    { t: '10:15:02', kind: 'tool', text: '<b>navigation_plot</b> dispatched' },
    { t: '10:15:03', kind: 'tool', text: '<b>navigation_plot</b> complete · 1.2s' },
    { t: '10:15:03', kind: 'tool', text: '<b>warp_tables</b> dispatched' },
    { t: '10:15:04', kind: 'tool', text: '<b>warp_tables</b> complete · 0.4s' },
    { t: '10:15:05', kind: 'status', text: 'Turn complete · 6d 4h transit computed' },
  ],
  usage: {
    context_tokens: 18240,
    context_length: 128000,
    input_tokens: 14210,
    output_tokens: 2218,
    api_calls: 34,
  },
}

// Synthetic managed-file library so the Files view and its search work offline
// (?demo=1). Keys are full directory paths; the root is the whole tree's base.
export const DEMO_FILES_ROOT = 'library'

/** @type {Record<string, { name: string, is_directory?: boolean, size?: number, mime_type?: string }[]>} */
export const DEMO_FILES = {
  library: [
    { name: 'reports', is_directory: true },
    { name: 'logs', is_directory: true },
    { name: 'images', is_directory: true },
    { name: 'readme.md', size: 1420, mime_type: 'text/markdown' },
    { name: 'crew-manifest.csv', size: 860, mime_type: 'text/csv' },
    { name: 'flight-manual.pdf', size: 184320, mime_type: 'application/pdf' },
  ],
  'library/reports': [
    { name: 'archive', is_directory: true },
    { name: 'status-report.md', size: 5120, mime_type: 'text/markdown' },
    { name: 'warp-diagnostics.json', size: 2210, mime_type: 'application/json' },
    { name: 'sensor-sweep.pdf', size: 96256, mime_type: 'application/pdf' },
  ],
  'library/reports/archive': [
    { name: 'stardate-41153-status.md', size: 4096, mime_type: 'text/markdown' },
    { name: 'stardate-41002-status.md', size: 3980, mime_type: 'text/markdown' },
  ],
  'library/logs': [
    { name: 'stardate-41153.log', size: 12800, mime_type: 'text/plain' },
    { name: 'gateway-boot.log', size: 6400, mime_type: 'text/plain' },
  ],
  'library/images': [
    { name: 'nebula.png', size: 204800, mime_type: 'image/png' },
  ],
}

// A 1×1 PNG so the image preview renders offline instead of a broken tile.
export const DEMO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

// A tiny valid one-page PDF (renders in the file preview's <iframe> offline).
export const DEMO_PDF =
  'data:application/pdf;base64,JVBERi0xLjQKJeLjz9MKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMjAgMjIwXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA5NCA+PgpzdHJlYW0KQlQgL0YxIDIwIFRmIDI0IDE1MCBUZCAoTENBUlMgIExpYnJhcnkpIFRqIEVUCkJUIC9GMSAxMiBUZiAyNCAxMjAgVGQgKERlbW8gUERGIHByZXZpZXcpIFRqIEVUCgplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMDAwMDAwMTIxIDAwMDAwIG4gCjAwMDAwMDAyNDcgMDAwMDAgbiAKMDAwMDAwMDM5MSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjQ2MQolJUVPRgo='

/** @type {Record<string, string>} */
export const DEMO_FILE_TEXT = {
  'library/readme.md':
    '# Library\n\nManaged files for the operator console.\n\n- `reports/` — status reports and archive\n- `logs/` — gateway logs\n- `images/` — star charts and sensor captures\n\nDemonstration data — no backend is contacted.',
  'library/crew-manifest.csv': 'name,post,shift\nDirk,Operator,alpha\nDetlef,First Officer,alpha\nNils,Cadet,gamma\n',
  'library/reports/status-report.md':
    '## Status report\n\nAll systems nominal. Warp core at 92% efficiency.\n\n**Action:** schedule a diagnostics run before the next departure.',
  'library/reports/warp-diagnostics.json':
    '{\n  "core": "online",\n  "efficiency": 0.92,\n  "nacelles": ["port: ok", "starboard: ok"]\n}\n',
  'library/reports/archive/stardate-41153-status.md': '### Stardate 41153\n\nArchive copy of the weekly report.\n',
  'library/reports/archive/stardate-41002-status.md': '### Stardate 41002\n\nArchive copy of the weekly report.\n',
  'library/logs/stardate-41153.log': '10:15:00 INFO gateway ready\n10:15:01 INFO protocol online\n10:15:07 WARN nacelle fluctuation detected\n',
  'library/logs/gateway-boot.log': '09:58:12 INFO boot\n09:58:13 INFO listening on 0.0.0.0\n',
}
