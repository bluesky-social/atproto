---
'@atproto/oauth-provider-ui': patch
---

Show how sensitive each permission is on the consent screen's permission row itself, on one scale (default, caution, danger), instead of in separate warning boxes below the list. Full control over the account's identity is now marked as dangerous alongside access to every space. Any dangerous permission asks for a single "I trust this app with sensitive access to my account" acknowledgment, which disables Authorize until ticked, the same way the terms do. The email permission is now a switch, and space access badges are neutral.
