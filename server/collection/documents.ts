import { createRequire } from 'node:module'

// Parse a supplied response in a detached document. Do not attach a browsing
// context, run page scripts or load any referenced subresources. Keep the DOM
// dependency out of read-only API startup and the ordinary CSV/JSON fast path.
const require = createRequire(import.meta.url)
let parser: DOMParser | undefined
function getParser() {
  if (!parser) {
    const { JSDOM } = require('jsdom') as typeof import('jsdom')
    const { DOMParser } = new JSDOM('').window
    parser = new DOMParser()
  }
  return parser
}

export function htmlDocument(body: string): Document {
  const doc = getParser().parseFromString(body, 'text/html')
  for (const element of doc.querySelectorAll('script, style, template, noscript')) element.remove()
  return doc
}

export function xmlDocument(body: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error('check_manually')
  const doc = getParser().parseFromString(body, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('check_manually')
  return doc
}
