---
"@atproto/api": patch
---

Fix `matchMuteWords` stopping at the first word that contains a `/` (such as `and/or`), which made it miss muted words later in the text.
