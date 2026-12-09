export type Nivel = 'simples' | 'media' | 'complexa'

export type Esforco = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type Delegada = {
  titulo: string
  nome: string
  nivel: Nivel
  modelo: string
  esforco?: Esforco
  /** id da sessão filha (local_...), quando o start_session o devolveu */
  id?: string
  /** prompt original (sem o protocolo), para reenviar numa escalada */
  prompt?: string
  inicio?: number
  fim?: number
  estado?: 'andamento' | 'concluida' | 'bloqueada'
  /** primeiras palavras do relatório do agente */
  detalhe?: string
  /** esta delegada já é uma reexecução escalada: não escala de novo */
  escalada?: boolean
  /** arquivos citados no prompt (minúsculos, com /), para detectar conflito */
  arquivos?: string[]
  /** impressão do pedido inteiro (modelo, título e prompt), para deduplicar delegações */
  chave?: string
}

/** Uma rodada de revisão do Codex (somente leitura) num repositório escolhido. */
export type Revisao = {
  titulo: string
  pasta: string
  /** 1 ou 2: rodada dentro do ciclo da tarefa */
  rodada: number
  estado: 'rodando' | 'pronta' | 'falhou' | 'pulada'
  inicio: number
  fim?: number
  motivo?: string
}

declare module 'claude-code' {
  interface PluginState {
    orquestrador: {
      modo: 'auto' | 'ligado' | 'desligado'
      executor: boolean
      classificou: boolean
      perguntou: boolean
      pedidoCurto: boolean
      delegadas: Shaped<Delegada[]>
      revisoes: Shaped<Revisao[]>
    }
  }
}
