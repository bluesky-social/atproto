import * as plc from '@did-plc/lib'
import { isEmailValid } from '@hapi/address'
import { isDisposableEmail } from 'disposable-email-domains-js'
import { MINUTE, check } from '@atproto/common'
import {
  type ExportableKeypair,
  type Keypair,
  P256Keypair,
  Secp256k1Keypair,
  parseDidKey,
} from '@atproto/crypto'
import { type AtprotoData, ensureAtpDocument } from '@atproto/identity'
import type { DidString, HandleString } from '@atproto/syntax'
import {
  AuthRequiredError,
  InvalidRequestError,
  type MethodAuthVerifier,
  type Server,
} from '@atproto/xrpc-server'
import { NEW_PASSWORD_MAX_LENGTH } from '../../../../account-manager/helpers/scrypt.js'
import type {
  EntrywayServiceOutput,
  UnauthenticatedOutput,
  UserServiceAuthOutput,
} from '../../../../auth-output.js'
import type { AppContext } from '../../../../context.js'
import { events } from '../../../../events.js'
import { baseNormalizeAndValidate } from '../../../../handle/index.js'
import { com } from '../../../../lexicons/index.js'
import { safeResolveDidDoc } from './util.js'

export default function (server: Server, ctx: AppContext) {
  // Behind an entryway, only the entryway calls createAccount, and user service
  // auth cannot verify its token: that reads the issuer's key from its DID
  // document, and the entryway's did:web does not resolve.
  const auth: MethodAuthVerifier<
    EntrywayServiceOutput | UserServiceAuthOutput | UnauthenticatedOutput
  > = ctx.cfg.entryway
    ? ctx.authVerifier.entrywayServiceOptional
    : ctx.authVerifier.userServiceAuthOptional

  server.add(com.atproto.server.createAccount, {
    rateLimit: {
      durationMs: 5 * MINUTE,
      points: 100,
    },
    auth,
    handler: async ({
      input,
      auth,
      req,
    }): Promise<com.atproto.server.createAccount.$Output> => {
      // @NOTE Until this code and the OAuthStore's `createAccount` are
      // refactored together, any change made here must be reflected over there.

      const requester =
        auth.credentials?.type === 'user_service_auth'
          ? auth.credentials.did
          : null
      const {
        did,
        handle,
        email,
        password,
        inviteCode,
        signingKey,
        kemKey,
        plcOp,
        kemPublished,
        deactivated,
      } = ctx.entrywayClient
        ? await validateInputsForEntrywayPds(ctx, input.body, auth)
        : await validateInputsForLocalPds(ctx, input.body, requester)

      await ctx.actorStore.create(did, signingKey, kemKey)

      try {
        const commit = await ctx.actorStore.transact(did, (actorTxn) => {
          return actorTxn.repo.createRepo([])
        })

        const canTombstone =
          // @NOTE IMPORTANT Because the user may be bringing their own did, we
          // must make sure not to tombstone their did on failure if we didn't
          // create it here.
          !ctx.entrywayClient && !input.body.did && !!plcOp

        // Generate a real did with PLC
        if (plcOp) {
          await ctx.plcClient.sendOperation(did, plcOp)
        }

        try {
          const didDoc = await safeResolveDidDoc(ctx, did, true)

          const creds = await ctx.accountManager.createAccountAndSession({
            did,
            handle,
            email,
            password,
            repoCid: commit.cid,
            repoRev: commit.rev,
            inviteCode,
            deactivated,
            kemPublished,
          })

          try {
            const sequenceEvt = !deactivated
            if (sequenceEvt) {
              await ctx.sequencer.sequenceAccountCreation(did, handle, commit)
            }

            try {
              await ctx.actorStore
                .clearReservedKeys(did, {
                  signingKey: signingKey.did(),
                  kemKey: kemKey.did(),
                })
                .catch((err) => {
                  // @NOTE This is a cleanup operation so we won't fail the whole
                  // flow if it fails, but we log it just in case
                  req.log.error(
                    {
                      did,
                      signingKeyDid: signingKey.did(),
                      kemKeyDid: kemKey.did(),
                      err,
                    },
                    'Failed to clear reserved keys',
                  )
                })

              events.accountCreated({
                source: com.atproto.server.createAccount.$lxm,
                did,
                invited: !!inviteCode,
                deactivated,
              })
              events.sessionCreated({
                source: com.atproto.server.createAccount.$lxm,
                did,
              })

              return {
                encoding: 'application/json' as const,
                body: {
                  handle,
                  did: did,
                  // @ts-expect-error https://github.com/bluesky-social/atproto/pull/4406
                  didDoc,
                  accessJwt: creds.accessJwt,
                  refreshJwt: creds.refreshJwt,
                },
              }
            } catch (err) {
              if (sequenceEvt) await ctx.sequencer.sequenceAccountDeletion(did)
              throw err
            }
          } catch (err) {
            await ctx.accountManager.deleteAccount(did)
            throw err
          }
        } catch (err) {
          if (canTombstone) {
            await ctx.plcClient.tombstone(did, ctx.plcRotationKey)
          }
          throw err
        }
      } catch (err) {
        // What this leaves hidden, the account deleter removes later. Its
        // failure must not replace the error that undid the creation.
        await ctx.actorStore.destroy(did).catch((cause) => {
          req.log.error(
            { did, err: cause },
            'failed to remove the store of an account whose creation failed',
          )
        })
        throw err
      }
    },
  })
}

const validateInputsForEntrywayPds = async (
  ctx: AppContext,
  input: com.atproto.server.createAccount.$InputBody,
  auth: EntrywayServiceOutput | UserServiceAuthOutput | UnauthenticatedOutput,
) => {
  const handle = baseNormalizeAndValidate(input.handle)

  const { did, plcOp } = input
  if (!did) {
    throw new InvalidRequestError('entryway pds requires bringing a DID')
  }
  if (!plcOp) {
    return validateInputsForEntrywayMigration(ctx, did, handle, auth)
  }
  if (!check.is(plcOp, plc.def.operation)) {
    throw new InvalidRequestError('invalid plc operation', 'IncompatibleDidDoc')
  }
  const plcRotationKey = ctx.cfg.entryway?.plcRotationKey
  if (!plcRotationKey || !plcOp.rotationKeys.includes(plcRotationKey)) {
    throw new InvalidRequestError(
      'PLC DID does not include service rotation key',
      'IncompatibleDidDoc',
    )
  }
  try {
    // @NOTE Validate keys used as reservation paths before looking them up.
    parseDidKey(plcOp.verificationMethods.atproto)
    if (plcOp.verificationMethods.atproto_kem !== undefined) {
      parseDidKey(plcOp.verificationMethods.atproto_kem)
    }
    await plc.assureValidSig([plcRotationKey], plcOp)
  } catch (err) {
    throw new InvalidRequestError('invalid plc operation', 'IncompatibleDidDoc')
  }
  const doc = plc.formatDidDoc({ did, ...plcOp })
  const data = ensureAtpDocument(doc)

  const signingKey =
    (await ctx.actorStore.getReservedSigningKeypair(did)) ??
    (await ctx.actorStore.getReservedSigningKeypair(data.signingKey))
  if (!signingKey) {
    throw new InvalidRequestError('reserved signing key does not exist')
  }

  validateAtprotoData(data, {
    handle,
    pds: ctx.cfg.service.publicUrl,
    signingKey: signingKey.did(),
  })

  // A genesis op that names a KEM key must name one reserved here: a DID doc
  // must never name a KEM key we do not hold.
  const opKemKey = plcOp.verificationMethods.atproto_kem
  let kemKey: ExportableKeypair | undefined
  if (opKemKey !== undefined) {
    kemKey = await ctx.actorStore.getReservedKemKeypair(did)
    if (kemKey?.did() !== opKemKey) {
      kemKey = await ctx.actorStore.getReservedKemKeypair(opKemKey)
    }
    if (kemKey?.did() !== opKemKey) {
      throw new InvalidRequestError('Unknown KEM key', 'IncorrectKemKey')
    }
  }

  return {
    did,
    handle,
    email: undefined,
    password: undefined,
    inviteCode: undefined,
    signingKey,
    // Without one in the genesis op, the account gets an unpublished key that
    // the entryway publishes later
    kemKey: kemKey ?? (await P256Keypair.create({ exportable: true })),
    plcOp,
    // In the genesis op, which is sent to PLC before the account is recorded
    kemPublished: opKemKey !== undefined,
    deactivated: false,
  }
}

/**
 * Migrating an existing account (did:plc or did:web) into a PDS that sits
 * behind an entryway. The entryway owns the user's credentials and is
 * responsible for verifying that the user controls the DID (e.g. via a service
 * auth token minted by their current PDS) before calling this route with its
 * own service JWT.
 */
const validateInputsForEntrywayMigration = async (
  ctx: AppContext,
  did: DidString,
  handle: HandleString,
  auth: EntrywayServiceOutput | UserServiceAuthOutput | UnauthenticatedOutput,
) => {
  if (auth.credentials?.type !== 'entryway_service') {
    throw new AuthRequiredError(
      'entryway pds requires a plcOp, or entryway service auth to migrate an existing DID',
    )
  }

  // the entryway is authoritative for handles, but the handle must still be
  // available on this pds.
  const existing = await ctx.accountManager.getAccount(handle, {
    includeTakenDown: true,
    includeDeactivated: true,
  })
  if (existing) {
    throw new InvalidRequestError(
      `Handle already taken: ${handle}`,
      'HandleNotAvailable',
    )
  }

  const signingKey = await Secp256k1Keypair.create({ exportable: true })
  const kemKey = await P256Keypair.create({ exportable: true })

  return {
    did,
    handle,
    email: undefined,
    password: undefined,
    inviteCode: undefined,
    signingKey,
    kemKey,
    plcOp: null,
    // The brought DID doesn't name the KEM key created from this PDS yet
    kemPublished: false,
    deactivated: true,
  }
}

const validateInputsForLocalPds = async (
  ctx: AppContext,
  input: com.atproto.server.createAccount.$InputBody,
  requester: string | null,
) => {
  const { email, password, inviteCode } = input
  if (input.plcOp) {
    throw new InvalidRequestError('Unsupported input: "plcOp"')
  }

  if (password && password.length > NEW_PASSWORD_MAX_LENGTH) {
    throw new InvalidRequestError(
      `Password too long. Maximum length is ${NEW_PASSWORD_MAX_LENGTH} characters.`,
    )
  }

  if (ctx.cfg.invites.required && !inviteCode) {
    throw new InvalidRequestError(
      'No invite code provided',
      'InvalidInviteCode',
    )
  }

  if (!email) {
    throw new InvalidRequestError('Email is required')
  } else if (!isEmailValid(email) || isDisposableEmail(email)) {
    throw new InvalidRequestError(
      'This email address is not supported, please use a different email.',
    )
  }

  // normalize & ensure valid handle
  const handle = await ctx.accountManager.normalizeAndValidateHandle(
    input.handle,
    { did: input.did },
  )

  // check that the invite code still has uses
  if (ctx.cfg.invites.required && inviteCode) {
    await ctx.accountManager.ensureInviteIsAvailable(inviteCode)
  }

  // check that the handle and email are available
  //
  // `actor_handle_lower_idx` and `account_email_lower_idx` enforce handle and
  // email uniqueness across taken down and deactivated accounts as well, so we
  // must check for them when surfacing handle availability.
  const availability = { includeTakenDown: true, includeDeactivated: true }
  const [handleAccnt, emailAcct] = await Promise.all([
    ctx.accountManager.getAccount(handle, availability),
    ctx.accountManager.getAccountByEmail(email, availability),
  ])
  if (handleAccnt) {
    throw new InvalidRequestError(`Handle already taken: ${handle}`)
  } else if (emailAcct) {
    throw new InvalidRequestError(`Email already taken: ${email}`)
  }

  // determine the did & any plc ops we need to send
  // if the provided did document is poorly setup, we throw
  const signingKey = await Secp256k1Keypair.create({ exportable: true })
  const kemKey = await P256Keypair.create({ exportable: true })

  let did: DidString
  let plcOp: plc.Operation | null
  let deactivated = false
  if (input.did) {
    if (input.did !== requester) {
      throw new AuthRequiredError(
        `Missing auth to create account with did: ${input.did}`,
      )
    }
    did = input.did
    plcOp = null
    deactivated = true
  } else {
    const formatted = await formatDidAndPlcOp(
      ctx,
      handle,
      input,
      signingKey,
      kemKey,
    )
    did = formatted.did as DidString
    plcOp = formatted.op
  }

  return {
    did,
    handle,
    email,
    password,
    inviteCode,
    signingKey,
    kemKey,
    plcOp,
    // The genesis op names the KEM key. A brought DID publishes it later.
    kemPublished: plcOp !== null,
    deactivated,
  }
}

const formatDidAndPlcOp = async (
  ctx: AppContext,
  handle: string,
  input: com.atproto.server.createAccount.$InputBody,
  signingKey: Keypair,
  kemKey: Keypair,
) => {
  // if the user is not bringing a DID, then we format a create op for PLC
  const rotationKeys = [ctx.plcRotationKey.did()]
  if (ctx.cfg.identity.recoveryDidKey) {
    rotationKeys.unshift(ctx.cfg.identity.recoveryDidKey)
  }
  if (input.recoveryKey) {
    rotationKeys.unshift(input.recoveryKey)
  }
  return plc.createOp({
    signingKey: signingKey.did(),
    kemKey: kemKey.did(),
    rotationKeys,
    handle,
    pds: ctx.cfg.service.publicUrl,
    signer: ctx.plcRotationKey,
  })
}
const validateAtprotoData = (
  data: AtprotoData,
  expected: {
    handle: string
    pds: string
    signingKey: string
  },
) => {
  // if the user is bringing their own did:
  // resolve the user's did doc data, including rotationKeys if did:plc
  // determine if we have the capability to make changes to their DID
  if (data.handle !== expected.handle) {
    throw new InvalidRequestError(
      'provided handle does not match DID document handle',
      'IncompatibleDidDoc',
    )
  } else if (data.pds !== expected.pds) {
    throw new InvalidRequestError(
      'DID document pds endpoint does not match service endpoint',
      'IncompatibleDidDoc',
    )
  } else if (data.signingKey !== expected.signingKey) {
    throw new InvalidRequestError(
      'DID document signing key does not match service signing key',
      'IncompatibleDidDoc',
    )
  }
}
