import type { AtUriString } from '@atproto/lex-schema'
import { AtUri } from '@atproto/syntax'
import type { HydrationState } from '../../../../hydration/hydrator.js'
import { social } from '../../../../lexicons/index.js'
import { uriToDid } from '../../../../util/uris.js'
import { externalRecordViewRefs } from '../../../../views/external.js'
import type { Views } from '../../../../views/index.js'

/** Apply discovery's mute filtering to every required content dependency. */
export function isAtmosphereContentVisible(
  views: Views,
  uri: AtUriString,
  state: HydrationState,
): boolean {
  const refs = externalRecordViewRefs(views, uri, state)
  return (
    !!refs &&
    refs.every((ref) => {
      const did = uriToDid(ref)
      return !!state.actors?.get(did) && !views.viewerMuteExists(did, state)
    }) &&
    (new AtUri(uri).collection !== social.grain.gallery.$type ||
      refs.length > 1)
  )
}
