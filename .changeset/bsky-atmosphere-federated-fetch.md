---
'@atproto/bsky': patch
---

The Atmosphere Explore endpoints fetch their configuration with the federated fetch, bounded per call to 5 seconds and 512 KiB. The federated fetch gets a backstop timeout and response headers deadline of 30 seconds, or twice `BSKY_FEED_GEN_SKELETON_TIMEOUT` if longer.
