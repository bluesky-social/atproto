import { describe, expect } from 'vitest'
import { ComAtprotoModerationDefs } from '@atproto/api'
import { postsTest } from '@atproto/dev-infra/fixtures'

// The tests read the reports through the subject statuses only.
const it = postsTest.extend(
  'reports',
  { scope: 'file', auto: true },
  async ({ network, sc }) => {
    await Promise.all([
      sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.bob,
        },
        reportedBy: sc.dids.carol,
      }),
      sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.admin.defs#repoRef',
          did: sc.dids.alice,
        },
        reportedBy: sc.dids.carol,
      }),
      sc.createReport({
        reasonType: ComAtprotoModerationDefs.REASONSPAM,
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: sc.posts[sc.dids.bob][0].ref.uriStr,
          cid: sc.posts[sc.dids.bob][0].ref.cidStr,
        },
        reportedBy: sc.dids.carol,
      }),
    ])
    await network.processAll()
  },
)

describe('moderation', () => {
  it('allows setting a priority score.', async ({ network }) => {
    const modClient = network.ozone.getModClient()
    const { subjectStatuses: before } = await modClient.queryStatuses({})
    await Promise.all([
      modClient.emitEvent({
        subject: before[before.length - 1].subject,
        event: {
          $type: 'tools.ozone.moderation.defs#modEventPriorityScore',
          score: 10,
        },
      }),
      modClient.emitEvent({
        subject: before[before.length - 2].subject,
        event: {
          $type: 'tools.ozone.moderation.defs#modEventPriorityScore',
          score: 5,
        },
      }),
    ])
    const { subjectStatuses: after } = await modClient.queryStatuses({
      sortDirection: 'desc',
      sortField: 'priorityScore',
    })

    // Verify that highest priority score item is first
    expect(after[0].priorityScore).toBe(10)
    expect(after[1].priorityScore).toBe(5)
    expect(after[0].subject).toMatchObject(before[before.length - 1].subject)
    expect(after[1].subject).toMatchObject(before[before.length - 2].subject)
  })

  it('allows setting a priority score.', async ({ network }) => {
    const modClient = network.ozone.getModClient()
    const { subjectStatuses } = await modClient.queryStatuses({
      minPriorityScore: 6,
      sortDirection: 'desc',
      sortField: 'priorityScore',
    })

    // Verify that highest priority score item is first
    expect(subjectStatuses[0].priorityScore).toBe(10)
    expect(subjectStatuses.length).toBe(1)
  })
})
