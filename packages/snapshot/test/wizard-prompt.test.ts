/** The questions of the wizard, on streams that a test writes to. No test waits on a real terminal. */

import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { ConfigError } from '../src/exit'
import { createPrompter } from '../src/wizard/prompt'
import { Back, createQuestions } from '../src/wizard/questions'
import { scripted } from './scripted'

/** A prompter on two streams, with everything it wrote. */
const onStreams = () => {
  const input = new PassThrough()
  const output = new PassThrough()
  let written = ''
  output.on('data', (chunk) => { written += String(chunk) })
  return { input, prompter: createPrompter(input, output), written: () => written }
}

describe('the prompter', () => {
  it('writes a question and gives the line that answers it', async () => {
    const { input, prompter, written } = onStreams()
    const first = prompter.ask('Name: ')
    input.write('umami\n')
    expect(await first).toBe('umami')
    const second = prompter.ask('Folder: ')
    input.write('out\n')
    expect(await second).toBe('out')
    expect(written()).toBe('Name: Folder: ')
  })

  it('writes nothing of a secret', async () => {
    const { input, prompter, written } = onStreams()
    const asked = prompter.askSecret('Secret: ')
    input.write('not shown\u007f\u007fwn\r')
    expect(await asked).toBe('not shown')
    expect(written()).toBe('Secret: \n')
    const next = prompter.ask('Name: ')
    input.write('umami\n')
    expect(await next).toBe('umami')
  })

  it.each(['ask', 'askSecret'] as const)('stops when the input ends at `%s`', async (kind) => {
    const { input, prompter } = onStreams()
    const asked = prompter[kind]('Name: ')
    input.end()
    await expect(asked).rejects.toThrow(ConfigError)
    await expect(prompter[kind]('Name: ')).rejects.toThrow('The input ended')
  })

  it('stops at Ctrl-C in a secret, which the terminal does not act on then', async () => {
    const { input, prompter } = onStreams()
    const asked = prompter.askSecret('Secret: ')
    input.write('abc\u0003')
    await expect(asked).rejects.toThrow('The input ended')
  })
})

describe('the questions', () => {
  const asking = (...answers: string[]) => {
    const { prompter, asked } = scripted(answers)
    const out: string[] = []
    return { questions: createQuestions(prompter, (line) => out.push(line)), asked, out }
  }

  it('take the default for an empty answer, and show it', async () => {
    const { questions, asked } = asking('', '  other ', '')
    expect(await questions.text('Name', { initial: 'snapshot' })).toBe('snapshot')
    expect(await questions.text('Name', { initial: 'snapshot' })).toBe('other')
    expect(await questions.text('Requests file', { initial: '' })).toBe('')
    expect(asked).toEqual(['Name [snapshot]: ', 'Name [snapshot]: ', 'Requests file [none]: '])
  })

  it('ask again when the default has a problem, as they do for the same answer', async () => {
    const { questions, asked, out } = asking('', 'folder')
    expect(await questions.text('Folder', { initial: 'file', check: (answer) => answer === 'file' ? 'That is a file.' : undefined })).toBe('folder')
    expect([asked.length, out]).toEqual([2, ['That is a file.']])
  })

  it('take `none` for nothing where that is the default', async () => {
    const { questions } = asking('none')
    expect(await questions.text('Requests file', { initial: '' })).toBe('')
  })

  it('ask again when there is no default, or the answer has a problem', async () => {
    const { questions, asked, out } = asking('', 'x', 'yy')
    expect(await questions.text('Address', { check: (answer) => answer.length < 2 ? 'That is too short.' : undefined })).toBe('yy')
    expect(asked).toEqual(['Address: ', 'Address: ', 'Address: '])
    expect(out).toEqual(['This needs an answer.', 'That is too short.'])
  })

  it('offer a choice, by its name or the start of it', async () => {
    const { questions, asked, out } = asking('nobody', 'adm', '')
    const levels = { visitor: 'reads what the public does', administrator: 'reads everything' }
    expect(await questions.choose('Access level', levels, 'visitor')).toBe('administrator')
    expect(await questions.choose('Access level', levels, 'visitor')).toBe('visitor')
    expect(asked[0]).toBe('Access level (visitor/administrator) [visitor]: ')
    expect(out.slice(0, 3)).toEqual(['  visitor: reads what the public does', '  administrator: reads everything', 'Answer visitor or administrator.'])
  })

  it('confirm with yes or no', async () => {
    const { questions, asked } = asking('', '', 'Y', 'no')
    expect([await questions.confirm('Go on?', true), await questions.confirm('Sure?', false), await questions.confirm('Sure?', false), await questions.confirm('Go on?', true)]).toEqual([true, false, true, false])
    expect(asked[1]).toBe('Sure? (yes/no) [no]: ')
  })

  it('go back at any of them, and count what was asked', async () => {
    const { questions } = asking('back', 'back', 'back', 'back')
    for (const ask of [() => questions.text('Name', {}), () => questions.choose('Level', { a: '' }, 'a'), () => questions.confirm('Go on?', true), () => questions.secret('Secret')]) await expect(ask()).rejects.toThrow(Back)
    expect(questions.asked()).toBe(4)
  })
})
