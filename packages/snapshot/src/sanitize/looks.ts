// Tells whether a text looks like an address or a telephone number, and gives a name as it may be printed.

/** An address outside `example.com`. The name of an image such as `logo@2x.png` is none. */
const ADDRESS = /[\w.+-]@(?!example\.com(?!\.?[\w-])|\d+x\.)[\w-]+(\.[\w-]+)*\.[a-z]{2,}/i

/**
 * A number as it is written to be called: with its country or a zero first, and eight digits or more. The one that
 * `REPLACERS` makes up is none.
 */
const TELEPHONE = /(?<![\w.:/+#-])(?!\+12025550100(?!\d))(?:\+\d|\(?0\d)(?:[ ().-]{0,2}\d){6,13}(?![\w-])/

/** Whether a text has an address outside `example.com` in it. */
export const hasAddress = (text: string): boolean => ADDRESS.test(text)

/** Whether a text has something in it that looks like a telephone number. */
export const hasTelephone = (text: string): boolean => TELEPHONE.test(text)

/** The name of a type, a field or a key as it is printed. One that looks personal or is more than one word is not repeated. */
export const printed = (name: string): string => /\s/.test(name.trim()) || hasAddress(name.replaceAll('%40', '@')) || hasTelephone(name) ? '*' : name
