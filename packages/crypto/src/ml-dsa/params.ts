import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import {
  ML_DSA_44_DID_PREFIX,
  ML_DSA_44_JWT_ALG,
  ML_DSA_65_DID_PREFIX,
  ML_DSA_65_JWT_ALG,
  ML_DSA_87_DID_PREFIX,
  ML_DSA_87_JWT_ALG,
} from '../const.js'

export type MlDsaJwtAlg =
  typeof ML_DSA_44_JWT_ALG | typeof ML_DSA_65_JWT_ALG | typeof ML_DSA_87_JWT_ALG

/** A FIPS 204 parameter set and its did:key encoding. */
export type MlDsaParams = {
  jwtAlg: MlDsaJwtAlg
  prefix: Uint8Array
  publicKeyLength: number
  signatureLength: number
  dsa: typeof ml_dsa44
}

export const ML_DSA_44_PARAMS: MlDsaParams = {
  jwtAlg: ML_DSA_44_JWT_ALG,
  prefix: ML_DSA_44_DID_PREFIX,
  publicKeyLength: 1312,
  signatureLength: 2420,
  dsa: ml_dsa44,
}

export const ML_DSA_65_PARAMS: MlDsaParams = {
  jwtAlg: ML_DSA_65_JWT_ALG,
  prefix: ML_DSA_65_DID_PREFIX,
  publicKeyLength: 1952,
  signatureLength: 3309,
  dsa: ml_dsa65,
}

export const ML_DSA_87_PARAMS: MlDsaParams = {
  jwtAlg: ML_DSA_87_JWT_ALG,
  prefix: ML_DSA_87_DID_PREFIX,
  publicKeyLength: 2592,
  signatureLength: 4627,
  dsa: ml_dsa87,
}

export const mlDsaParams = (jwtAlg: string): MlDsaParams => {
  switch (jwtAlg) {
    case ML_DSA_44_JWT_ALG:
      return ML_DSA_44_PARAMS
    case ML_DSA_65_JWT_ALG:
      return ML_DSA_65_PARAMS
    case ML_DSA_87_JWT_ALG:
      return ML_DSA_87_PARAMS
    default:
      throw new Error(`Unsupported ML-DSA parameter set: ${jwtAlg}`)
  }
}
