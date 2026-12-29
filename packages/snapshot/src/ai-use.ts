// What the project says of how it is built with AI. The words are the maintainer's, and this is their one source: a test
// holds each page that has them to it. It must not print anything.

/** How the project is built, and how the mock's answers are checked. */
export const STATEMENT = 'Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock\'s answers are checked against answers recorded from a real Drupal.'

/** What that means for sanitizing, where the statement or its first sentence comes before it. */
export const SANITIZATION = 'The sanitization rules were written the same way. They are a best effort: read the report before you share a snapshot.'

/** The page that says more. */
export const AI_USE_PAGE = 'https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md'

/** One line of it, for where somebody asks a command about itself. No other output of a command has it. */
export const AI_USE_LINE = `Built by a human using an AI assistant: ${AI_USE_PAGE}`
