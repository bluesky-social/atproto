---
"@atproto/dev-env": minor
---

Services listen on a port the OS picks, or take over a socket bound before they are configured (`ReservedPort`), rather than on port numbers picked ahead of time, which another process could bind first. `TestBsky` indexes a PDS's repos once `subscribeRepos()` is called, rather than subscribing to `repoProvider` from its config, and `BskyConfig` drops `repoProvider` and `pdsPort`.
