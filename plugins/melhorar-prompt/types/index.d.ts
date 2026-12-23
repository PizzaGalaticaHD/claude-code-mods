declare module 'claude-code' {
  interface PluginState {
    'melhorar-prompt': {
      busy: boolean
      previous: string | null
    }
  }
}
