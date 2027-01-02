# Examples

Each example uses the mock as a consumer would. CI runs them all, apart from the steps of `ci` that install or publish something.

| Example      | Shows                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| `jest`       | CommonJS in jsdom on Node 16: axios spies and an adapter, with a server in its own process or the test's    |
| `vitest`     | A server per suite, and an extension for a module the preset does not have                                  |
| `playwright` | A browser reading across origins, with a reset after each test                                              |
| `cypress`    | Tasks for reset and sign-in                                                                                 |
| `nextjs`     | A real Next.js site with next-drupal, covering draft mode and a save calling the site back                  |
| `extensions` | The extensions those use                                                                                    |
| `ci`         | Pipelines for GitLab and GitHub that record a site into a snapshot, compare it with the last and publish it |
| `overlays`   | Overlays recorded from sites with more than the preset, which the engine's tests replay                     |
