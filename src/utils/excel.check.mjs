// Smallest check that fails if the stacked multi-worker layout breaks.
// Run: node src/utils/excel.check.mjs
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { writeWorkerSection } from './excel.js'

const report = (name, rows, total) => ({ full_name: name, rows, total_paid: total })
const shift = (d, h, r, p) => ({ shift_date: d, hours: h, rate: r, total_paid: p, kind: 'shift' })
const intern = (d, h) => ({ shift_date: d, hours: h, rate: null, total_paid: 0, kind: 'internship' })

const ws = new ExcelJS.Workbook().addWorksheet('דוח טיפים')
const reports = [
  report('דנה', [shift('2026-08-01', 5, 40, 200)], 200),
  report('יוסי', [shift('2026-08-02', 4, 40, 160), intern('2026-08-03', 3)], 160),
]
reports.forEach((r, i) => {
  if (i > 0) ws.addRow([])
  writeWorkerSection(ws, r, '2026-08-01', '2026-08-31')
})

// Section 1: title, from, to, blank, header, 1 row, total = rows 1-7.
// Blank separator = row 8, so section 2's title lands on row 9.
assert.equal(ws.getRow(1).getCell(1).value, 'דוח טיפים — דנה')
assert.equal(ws.getRow(9).getCell(1).value, 'דוח טיפים — יוסי')

// Each title merges across all four columns on its own row -- the bug this
// guards is a hardcoded A1:D1 merging the wrong row for later sections.
for (const r of [1, 9]) {
  assert.ok(ws.getCell(r, 1).isMerged, `title row ${r} not merged`)
  assert.equal(ws.getCell(r, 4).master.address, ws.getCell(r, 1).address)
}

// Internship row: no rate, no money, hours still counted.
assert.deepEqual(ws.getRow(15).values.slice(1), ['03/08', 3, 'התלמדות', ''])
assert.deepEqual(ws.getRow(16).values.slice(1), ['סה"כ', '', '', 160])

console.log('excel.check.mjs OK')
