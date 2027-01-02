// The kinds of question the wizard has, each with its default in brackets and `back` as an answer.
// It decides nothing about the answers but whether they are ones.
import type { Prompter } from './prompt.ts'

/** Thrown when the answer is to go back a step. */
export class Back extends Error {}

/** What a text may be. Without `initial` it needs an answer, and an empty one means none. */
export interface TextOptions {
  initial?: string
  /** Gives what is wrong with an answer, be it typed or the default. The question is then asked again. */
  check?: (answer: string) => string | undefined
}

export interface Questions {
  text: (question: string, options?: TextOptions) => Promise<string>
  /** Asks for one of some names, each with what it does. */
  choose: <Name extends string>(question: string, options: Record<Name, string>, initial: NoInfer<Name>) => Promise<Name>
  confirm: (question: string, initial: boolean) => Promise<boolean>
  /** Asks for a secret, which is not shown. It is empty when none is given. */
  secret: (question: string) => Promise<string>
  /** How many questions were asked so far. */
  asked: () => number
}

const NONE = 'none'

/**
 * Makes the questions.
 *
 * @param prompter - What asks them.
 * @param print - Prints a line.
 * @param holdsSecret - Whether an answer has a secret in it that was given before. Such an answer is asked for again, as it would be shown and written.
 */
export const createQuestions = (prompter: Prompter, print: (line: string) => void, holdsSecret: (answer: string) => boolean = () => false): Questions => {
  let count = 0
  const answerTo = async (ask: Prompter['ask'], question: string): Promise<string> => {
    count++
    const answer = (await ask(question)).trim()
    if (answer.toLowerCase() === 'back') throw new Back()
    return answer
  }
  /** What keeps an answer out of any config. */
  const unwritable = (answer: string): string | undefined => {
    if (answer.includes('${')) return 'An answer cannot hold `${`, which the config takes for the name of a variable.'
    return holdsSecret(answer) ? 'That has the secret in it, which no file may hold.' : undefined
  }
  const text: Questions['text'] = async (question, { initial, check } = {}) => {
    const shown = initial === undefined ? '' : ` [${initial || NONE}]`
    for (;;) {
      const given = await answerTo(prompter.ask, `${question}${shown}: `)
      const answer = given === '' || (initial === '' && given === NONE) ? initial : given
      const problem = answer === undefined ? 'This needs an answer.' : unwritable(answer) ?? check?.(answer)
      if (answer !== undefined && !problem) return answer
      print(problem!)
    }
  }
  const pick = async <Name extends string>(question: string, names: Name[], initial: Name): Promise<Name> => {
    const named = (answer: string): Name | undefined => names.find((name) => name === answer.toLowerCase()) ?? names.find((name) => name.startsWith(answer.toLowerCase()))
    const answer = await text(`${question} (${names.join('/')})`, { initial, check: (given) => named(given) ? undefined : `Answer ${names.join(' or ')}.` })
    return named(answer)!
  }
  return {
    text,
    choose: (question, options, initial) => {
      const names = Object.keys(options) as Array<typeof initial>
      for (const name of names) print(`  ${name}: ${options[name]}`)
      return pick(question, names, initial)
    },
    confirm: async (question, initial) => await pick(question, ['yes', 'no'], initial ? 'yes' : 'no') === 'yes',
    secret: (question) => answerTo(prompter.askSecret, `${question}: `),
    asked: () => count,
  }
}
