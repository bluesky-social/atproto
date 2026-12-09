import type { JwsAlgorithm, PrivateJwk } from '@atproto/jwk'

/**
 * SHA-512 thumbprints of client authentication keys, as jose 5.3.0 computed
 * them (`calculateJwkThumbprint(await exportJWK(key), "sha512")`) for the
 * `jkt` stored with each session (ClientAuth). Generated once, with node:crypto
 * keys: the stored values must not change.
 */
export const JOSE5_CLIENT_AUTH_THUMBPRINTS: readonly {
  note: string
  alg: JwsAlgorithm
  privateJwk: PrivateJwk
  jkt: string
}[] = [
  {
    note: 'EC P-256',
    alg: 'ES256',
    privateJwk: {
      kty: 'EC',
      x: 'ZQ7BYlnqT_IJZSbxeqmqpA8NNzEJ6MbsS67rHlm-nSA',
      y: 'rIfxSw_aIDGcm_Uw43E6d5udxGc72e6HHe6iVk-mleM',
      crv: 'P-256',
      d: 'WXKgPd4a1D9JymlHLY2oPIehhcNmq9hu3zMoSa0GQFo',
    },
    jkt: 'dXkJmUA6FlhOXAPrpsrzIh9jH2IY6LCucozCxoxp98Bb_16sVZW_H-SE4E4OegzSklilNn1eD166sOvh1IngKw',
  },
  {
    note: 'EC P-384',
    alg: 'ES384',
    privateJwk: {
      kty: 'EC',
      x: 'TfYkv4Da0cVcoWlZG19DT6o1RJrZN0wYfWipR_50fOTZQFTLErgJZ0wWPlYAyjXC',
      y: 'DFR0ldD1jZXUUi6r3RcMIZPpogQ898RZ-spiqnEwWiRGl7JFoVcFmvcrjVrlSIh8',
      crv: 'P-384',
      d: 'vQIYF-zAPnttMEfc9Yr5KRC9WGvS6rlpOmZhbaYJkfYB85VtkdH11IBxAKUk_koR',
    },
    jkt: 'bTyagtFm3kQTsXckze10RgPheU1DwmQEI_xOC-wThmpOF0dXzswm7g-RMEIwFGsdxRFIqO-HNxWhGZCdkLdgIg',
  },
  {
    note: 'EC P-521',
    alg: 'ES512',
    privateJwk: {
      kty: 'EC',
      x: 'AL-epx4pcNmujc0ounha9yTjscf1MnSAd7JP3S4weE9YyHj03s6EJJezP6we9rHPDoLa-TQGFvpivMd5J__xf4Jn',
      y: 'ACJqmmVfIy1_f1D5VeYdTx7laa5CaGmzf4uV3iwRFD1XJ7g_2X4_94jYHvGTajS6b3GooWuzRB40fweG0_ATr3rL',
      crv: 'P-521',
      d: 'AOnmY5oAWDgqv1C3DBV-nNYQqHTV6IT13ZTzBxufAxAHI9lHzluV--XKnuqrhDs5FhCDqp3sVlmdGr6tlcGEK7XX',
    },
    jkt: 'r_rBegg2ZBqG_IsHSbmTy0EymPwTVu3ZgO3fsiD5xl2KBXQuK043Dma8CrWePnUXguKZVW_RCgMJFWcvQYYPKA',
  },
  {
    note: 'EC secp256k1',
    alg: 'ES256K',
    privateJwk: {
      kty: 'EC',
      x: 'dUK8fjYqOVo52BO_QIT4-uasbg57zAqyTA1OCIwPENE',
      y: 'wxMkQa2OeXszABUenBr9TlMsbRERo9_h7UsV18ImWKs',
      crv: 'secp256k1',
      d: 'GuUka7s00wvVb6YjKX6eKrjpKanbMAmYeKNfnFlk5yw',
    },
    jkt: 'C82Y7CcGnmFPj87NJpE7tMHoTdxo1EvMTu2A_4xoAotpqt0kWc4iBy5yMez15rsofODmLQBP1ZZ8WIXKf9YMqQ',
  },
  {
    note: 'RSA 2048',
    alg: 'RS256',
    privateJwk: {
      kty: 'RSA',
      n: 'xxPWQErtJzRUnCnob_Y-Ska-Xs5gBNG9qHsTcXR3A-NDHZtquzXv-Fs9J3bU2xJojoqScC0v6-YR-_WLpGysBg-Z6ezD_lPpFVT6fU1AtAwyupScry_sR8g7QECHnxHPWBEMojbbgolwC6zHRiZFbgfPmNUtur6i22MDsB2ziWEUnr9Sfn1YQQ5DsOXERjS31P76g-tQOncIqRyqh36fHl5A_0clBBdKLXLsIG8G-eqWwe-V0g9fNiyc8ZiVzQfqLHy-pItbM4bvYB4grfYF9NQfLXtVkMkXQWM_aReYrhxKc1gOp73_3dJNTwzNmhKsW5A1l--fJWe43DMWZ902ww',
      e: 'AQAB',
      d: 'BYF2cPPBiE6JsoH0NDh-s4YuWKfjfu6gDKtOt9oNOpXL8uMr-f59YwR-9fry2xYwvxR1BVYyl5cW0z2QvZzlywseahpKt1txvE3L2bBLxE78Di3zAWNVaQzQGrBOL-eJsPlTvJ7AxmTvrNr77eQ8ElVz99mZeKsyDNg5r2K65uc0YXEum7425cqBhXLcFkdugh2FaOXFqER8dEdxpkB0fJDlfKNQhGswixYIJyCvcVpv1HAuwKMvRLLr4l9SmPHEs0geMk97Vm5ZzSRdfmGOVFzCW63SPEXhgnG1Z3xDrvH5OXUJcYxmxDfHuMOSzKsQjQUlUCdv5mMllUVuTB_yFQ',
      p: '-mP8C_ZIr16fEF9LS-ZYC9sYvdNdLrwwrgOkWhDf_OBFKOeMhamPVyZF3w1MpPtnUNLch0n3dBES-eMpG8ATugxFr3gzprN2Xo9rzxqL-zg8_AJNPuAP7Mcvc3TV1R8otFrcHSQXZVqc60RAX62fJqY1V2TsUVnmqEi2MJYtpa8',
      q: 'y4mRDpxtoXfzth1cY7vOuAuxDl-9TDaTFmOqdxCzAmzLeXlIwo93pC0ox7PjzYtG3dtMg9ulhr0eo6aF8Dte4BsDyq5mlcrlYjTiQD0t6frvmA39BPODmHVeiyrku4x1JryR2Y_Rx2kSgUATUtd_AKWmPmm1ZtHIZVUgumEnGS0',
      dp: 'Vu4ZlomV6JTAQq3i9WHuVYdmipj0NAKQIAoRqFdNfHzcZfwl1E3u_wHBplP2tRy3XN8oQywR5lD7NpiAMCs6bhBOrUHdJNYPlXrToh6EVN7MhW3DJb4iqUDqH3qDtq9PsXYOD2v1V3HjIucaNl2P8Jop0MKwLPo6U1iTMEEjbe8',
      dq: 'PlGWimS25HN3uVDwEtFUD-H0ijQiH42uJ3LIpMAGLz3kZwMNlhSbSzdQfyTDIRH91rvoh47e9Yw-L1kzNUTYXcGnvYz8d-yxowoSJB0XS8a7SVEvIS72Id393pp5gjsVO5ENDxIL5wRy2AQoZnr4tdgCOKXhFuQweWZBKQ_KCtk',
      qi: 'PRCWqfViSJSULUrzfJrBvmbbyWG7m60eN84ysHhwAIUM9HuBPHF3BreRvg9acMumBxLhOtk3FoFzPAy4tlF3Tc82PMjCvfpSxShM2SV_1R3SDEaHyNvb40Ymu2XUDkkJjwcrq-DZiizCHU5NxBAolZyP_bC5AH2rKRggPBTtlBU',
    },
    jkt: 'Tw4dfMehRjBlmQw_6tCyGXDX5IGQ95TN9KoW-QyGi6oApg5i9UjDsMzWK6OY8VYuRZ2_D5pak_3Q3lZlUVv0wA',
  },
  {
    note: 'OKP Ed25519',
    alg: 'EdDSA',
    privateJwk: {
      kty: 'OKP',
      crv: 'Ed25519',
      x: 'SzxEMkRfm72eQCyjBpdAIrnMt0jxAfBf3ukSJdSIwys',
      d: 'HuFNSmOwbYGnAOLrxjAif_BR9n6HdK6R38y-1jOpo-Q',
    },
    jkt: 'WqhvZ2dSZoOWlSvD7WKlO8fKEbKz5VyKT9lK1NUR8jgkLetpGlmaLg-yKrjqfbVv-HmWvxqlOavBlj334mWACQ',
  },
]
