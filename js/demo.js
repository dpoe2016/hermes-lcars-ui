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
    { id: '20261206_101500_demo', title: 'Plot a course for the Deneb system', preview: 'Compute a safe warp trajectory avoiding the asteroid belt.', started_at: 1796556900, message_count: 18, source: 'desktop' },
    { id: '20261205_180200_demo', title: 'Diagnose the port nacelle fluctuation', preview: 'The starboard nacelle shows intermittent power dips.', started_at: 1796467320, message_count: 26, source: 'desktop' },
    { id: '20261204_093000_demo', title: 'Summarise the xenolinguistics briefing', preview: 'Condense the latest first-contact protocol notes.', started_at: 1796386200, message_count: 9, source: 'desktop' },
    { id: '20261203_141000_demo', title: 'Draft a duty roster for gamma shift', preview: 'Balance the roster across engineering and sciences.', started_at: 1796307000, message_count: 14, source: 'desktop' },
    { id: '20261201_112000_demo', title: 'Review the latest star chart updates', preview: 'Flag cartographic changes near the neutral zone.', started_at: 1796121600, message_count: 21, source: 'desktop' },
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
      text: "Course plotted to **Deneb** (Alpha Cygni), bearing 317 mark 12.\n\n- Distance: **1,614 light years**\n- Recommended: **warp 8.4** cruise, warp 9.2 through the open corridor\n- Estimated transit: **6 days, 4 hours** at sustained warp 8.4\n\nI routed us around the Tzenkethi exclusion zone and logged two resupply stops.",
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
