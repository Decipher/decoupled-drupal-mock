---
'decoupled-drupal-mock': minor
---

Every answer has the cache headers the recorded site sends: `Cache-Control`, `Vary` and `Expires`. A visitor's GET or HEAD is answered with the site's browser and proxy cache maximum age (`system.performance:cache.page.max_age`), such as `max-age=300, public`. It varies by `Cookie`, which core adds, and by `X-Consumer-ID`, which the Consumers module adds. A JSON:API 400 or 404 for a visitor is answered the same way. A request with a token or a signed-in session, a write, the session token and a server error are answered with `must-revalidate, no-cache, private`. A path no route takes varies by `X-Consumer-ID` alone, as the recorded sites' exception page does. A preset built before this sends none, until it is rebuilt.

A test that compares an answer's headers whole now also sees `Cache-Control`, `Vary`, `Expires` and `content-language`, so its expected headers need them too.

An extension's own answer gets these headers as well. A `Cache-Control` the extension sets is kept for a visitor's GET or HEAD. On a request with a token or a session, a write, or an answer of 500 or more, it is kept only when it says `no-store` or `private`, and otherwise the answer gets the site's private headers.
