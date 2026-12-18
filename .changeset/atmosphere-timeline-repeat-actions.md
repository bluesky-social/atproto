---
'@atproto/bsky': patch
---

Count an actor's repeats of one action on one subject, such as recommending an article twice, once in the Atmosphere timeline (`app.bsky.unspecced.getAtmosphereTimelineV2`), keeping the newest. Previously repeats inflated actor-group activity counts and could show as duplicate items or repeated subject-group actors.
