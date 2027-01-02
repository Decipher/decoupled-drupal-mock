/** Answers for the wizard, given in order in place of a terminal. */

import type { Prompter } from '../src/wizard/prompt'

/**
 * A prompter that answers from a list. One more question than there are answers is a failure of the test.
 *
 * @param answers - The answers in order, or one for each question by a part of its text. A question that none is for gets an empty one.
 */
export const scripted = (answers: string[] | Record<string, string | string[]>): { prompter: Prompter, asked: string[], left: () => string[] } => {
  const asked: string[] = []
  const list = Array.isArray(answers) ? [...answers] : undefined
  const byText = Array.isArray(answers) ? [] : Object.entries(answers).map(([part, given]) => ({ part, given: [given].flat() }))
  const ask = async (question: string): Promise<string> => {
    asked.push(question)
    if (!list) return byText.find(({ part, given }) => question.includes(part) && given.length)?.given.shift() ?? ''
    if (!list.length) throw new Error(`No answer is left for: ${question}`)
    return list.shift()!
  }
  return { prompter: { ask, askSecret: ask }, asked, left: () => list ?? byText.filter(({ given }) => given.length).map(({ part }) => part) }
}
