# Shared Handlers

Some endpoints have different NSIDs but basically identical implementations.

The best example is when we need an endpoint for both external and internal consumption, ex: `app.bsky.feed.getPosts` and `internal.bsky.feed.getPosts`.

They are in fact the same behavior, but we separate in 2 NSIDs to enforce different authentication mechanisms, and to allow for different options (e.g., allowing higher result limits on internal endpoints, not rate-limiting internal callers, allowing for moderation tweaks like ignoring blocks, etc).

The mechanism for sharing behavior across those 2 endpoints is a shared handler, which should live on this folder.

Basic rules:

1. Create a file with the same name as the last segment of the 2 NSIDs that will share it.
   1. One possible exception would be to allow for a singular variation, like `getPosts` and `getPost` endpoints sharing a `getPosts` handler.
2. Export only one function, the handler. This is not the place to share a myriad of utils.
3. The handler should get as parameters the options it needs to behave differently, like the limit of results to fetch, some option to ignore blocks, etc.
   1. The developer needs to call the shot of when it stops making sense to share a common handler if 2 endpoints start deviating too much and start needing to pass multiple options and the handler to have multiple alternative code paths.
