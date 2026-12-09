export type DpopProof = Readonly<{
  jti: string
  jkt: string
  htm: string
  htu: string
  /**
   * The first epoch second (an integer) at which the proof is no longer
   * accepted: how long its "jti" must be remembered.
   */
  acceptableUntil: number
}>
