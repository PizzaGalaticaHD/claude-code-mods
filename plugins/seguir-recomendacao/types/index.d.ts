declare module 'claude-code' {
  interface PluginState {
    'seguir-recomendacao': {
      /** Sugestão de próximo passo do próprio motor (só no terminal). */
      sugestao: string | null
      /** Texto da última resposta do agente principal (fonte da recomendação). */
      ultimaResposta: string | null
      /** O botão está consultando o modelo. */
      seguindo: boolean
    }
  }
}
