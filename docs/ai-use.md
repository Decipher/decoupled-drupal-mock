# AI use

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal.

## What AI wrote

The assistant worked on every part of the project: the engine and the snapshot tool, with their tests and these pages. The answers in a preset are not its work. A real Drupal gave them, and they are never edited by hand.

The sanitization rules were written the same way. They are a best effort: read the report before you share a snapshot. [Sanitizing a snapshot](sanitization.md) says what the tool can't find.

## Reviewing a change

The maintainer directs the work and reviews it. The pipeline checks each change too, and [Contributing](../CONTRIBUTING.md#before-you-push) lists what it runs.

## Checking an answer

What the mock answers comes from a recording or a probe of a real Drupal, and not from what seems right. Each preset has recorded requests with the answers that Drupal gave. The tests send those requests to the mock and compare. [Fidelity](../README.md#fidelity) has the numbers, and says what they don't cover.

`verify` does the same for a snapshot of your own site. An extension is outside the check, as its answers are written by hand.

## Who is responsible

Whoever opens a change is responsible for all of it, however it was written.

The project follows [Drupal.org's policy on AI-generated contributions](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/issue-etiquette#s-ai-generated-content). [Contributing](../CONTRIBUTING.md#ai-use) says what to disclose in a change.
