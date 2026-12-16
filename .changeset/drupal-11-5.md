---
'decoupled-drupal-mock-umami': patch
'decoupled-drupal-mock-dashi': patch
'decoupled-drupal-mock-haven': patch
'decoupled-drupal-mock-mercury': patch
---

Umami, Dashi, Haven and Mercury are recorded again from Drupal 11.5.0 with Decoupled Router 2.1.0. Dashi, Haven and Mercury move to Drupal CMS 2.3.0 with Drupal Canvas 1.14.1, which adds an Empty slot component to each. Mercury's testimonial card has a new active version. Each site was upgraded where it stood, so every UUID is as before.

Decoupled Router 2.1.0 changes its answer for a `path` under a language's prefix. The entity gains a `langcode`, and `jsonapi.basePath` and `jsonapi.pathPrefix` include the prefix, such as `/en/jsonapi`. A prefixed path to an entity resolves to that language's translation, so `/router/translate-path?path=/es/node/18` now gives the Spanish article. A path without a prefix answers as before.

Drupal 11.5 also adds the `design_token--design_token` type to each index, and moves the body field's type into the Text with Summary module, so the field's configuration names that module.
