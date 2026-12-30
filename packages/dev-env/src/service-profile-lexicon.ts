import type { LexiconDoc } from '@atproto/lexicon'
import { ServiceProfile } from './service-profile.js'

const LEXICONS: readonly LexiconDoc[] = [
  {
    lexicon: 1,
    id: 'com.atproto.moderation.basePermissions',
    defs: {
      main: {
        type: 'permission-set',
        title: 'Moderation',
        'title:lang': { fr: 'Modération' },
        detail: 'Create moderation reports',
        'detail:lang': {
          'fr-FR': 'Créer des rapports de modération',
        },
        permissions: [
          {
            type: 'permission',
            resource: 'rpc',
            aud: '*',
            lxm: ['com.atproto.moderation.createReport'],
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: 'com.example.calendar.basePermissions',
    defs: {
      main: {
        type: 'permission-set',
        title: 'Calendar',
        'title:lang': { fr: 'Calendrier' },
        detail: 'Manage your events and RSVPs',
        'detail:lang': {
          'fr-BE': 'Gérer vos événements et réponses',
        },
        permissions: [
          {
            type: 'permission',
            resource: 'rpc',
            inheritAud: true,
            lxm: [
              'com.example.calendar.listEvents',
              'com.example.calendar.getEventDetails',
              'com.example.calendar.getEventRsvps',
            ],
          },
          {
            type: 'permission',
            resource: 'repo',
            collection: [
              'com.example.calendar.event',
              'com.example.calendar.rsvp',
            ],
          },
          {
            type: 'permission',
            resource: 'blob',
            accept: ['image/*', 'video/*'],
          },
        ],
      },
    },
  },
  // A `space` declaration. The OAuth provider resolves this at token issuance to
  // expand a bare `space:com.example.group` grant into the space type's declared
  // collections, so a test that grants a bare space scope needs the doc to be
  // resolvable.
  //
  // @NOTE this does *not* make space record validation real: the PDS validates
  // records against a hardcoded schema map (see `repo/prepare.ts`), which has a
  // TODO for dynamic lexicon resolution. Records in a space collection still
  // report `validationStatus: 'unknown'`.
  {
    lexicon: 1,
    id: 'com.example.group',
    defs: {
      main: {
        type: 'space',
        key: 'any',
        title: 'Example Group',
        description: 'A permissioned group space, for dev and tests',
        'title:lang': { fr: 'Groupe Exemple' },
        collections: ['com.example.groupPost', 'com.example.groupNote'],
      },
    },
  },
]

export class LexiconAuthorityProfile extends ServiceProfile {
  /** Creates the DID of the lexicon authority on the PLC. */
  public static async create(
    plcUrl: string,
    userDetails = {
      email: 'lex-authority@test.com',
      handle: 'lex-authority.test',
      password: 'hunter2',
    },
  ) {
    const { did, didKey } = await ServiceProfile.createDid(
      plcUrl,
      userDetails.handle,
    )
    return new LexiconAuthorityProfile(did, didKey, plcUrl, userDetails)
  }

  async createRecords() {
    await this.agent.app.bsky.actor.profile.create(
      { repo: this.did },
      {
        displayName: 'Lexicon Authority',
        description: `the repo containing all the lexicons that can be resolved in dev`,
      },
    )

    for (const doc of LEXICONS) {
      await this.agent.com.atproto.repo.createRecord({
        repo: this.did,
        collection: 'com.atproto.lexicon.schema',
        rkey: doc.id,
        record: doc,
      })
    }
  }
}
