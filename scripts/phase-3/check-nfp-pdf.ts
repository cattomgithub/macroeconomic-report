// Private local comparison. Accept bytes via stdin only and never persist the document.
import { readFileSync } from 'node:fs'
import { checkNfpPdfText } from '../../server/collection/bls.ts'
import { pdfText } from '../../server/collection/pdfText.ts'

const [date, period] = process.argv.slice(2)
if (process.argv.length !== 4 || process.stdin.isTTY) throw new Error('expected_date_period_and_pdf')
console.log(JSON.stringify(checkNfpPdfText(date, period, pdfText(readFileSync(0), 5)), null, 2))
