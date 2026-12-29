// The ways a value is written in a text: as it is, in HTML and in a URL. It only changes strings.

/** A way to write a value. */
export type Form = (text: string) => string

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }

/** As PHP writes a value in a URL, which encodes more signs than JavaScript does. */
export const inUrl: Form = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`)

export const FORMS: Form[] = [(text) => text, (text) => text.replace(/[&<>"']/g, (sign) => ENTITIES[sign]!), inUrl, (text) => inUrl(text).replaceAll('%20', '+')]

/** A text as a pattern that only it fits. */
export const escaped: Form = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
