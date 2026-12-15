---
'@atproto/bsky': minor
'@atproto/dev-env': minor
---

Remove the admin password (`role`) auth and `BSKY_ADMIN_PASSWORDS`. `app.bsky.contact.sendNotification` accepts only internal service tokens, `com.atproto.admin.getSubjectStatus` and `com.atproto.admin.updateSubjectStatus` only the mod service.
