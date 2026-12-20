const fmtDate = (d) => {
  const s = String(d).slice(0, 10)
  return s.slice(8, 10) + '/' + s.slice(5, 7)
}

const DARK = 'FF111827'
const STRIPE = 'FFF3F4F6'
const WHITE = 'FFFFFFFF'

function styleHeader(row) {
  row.eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } }
    cell.font = { color: { argb: WHITE }, bold: true }
    cell.alignment = { horizontal: 'center' }
  })
}

function styleStripe(row, i) {
  row.eachCell(cell => {
    if (i % 2 !== 0) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STRIPE } }
    }
    cell.alignment = { horizontal: 'center' }
  })
}

function triggerDownload(buf, filename) {
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function safeName(str) {
  return str.replace(/[<>:"/\\|?*\s]+/g, '_')
}

export function writeWorkerSection(ws, report, from, to) {
  const title = ws.addRow([`דוח טיפים — ${report.full_name}`])
  ws.mergeCells(title.number, 1, title.number, 4)
  title.getCell(1).font = { bold: true, size: 14 }

  ws.addRow(['תאריך התחלה', from ?? 'כל הזמנים'])
  ws.addRow(['תאריך סיום', to ?? 'כל הזמנים'])
  ws.addRow([])

  styleHeader(ws.addRow(['תאריך', 'שעות', 'תעריף (₪/שעה)', 'סה"כ שולם (₪)']))

  report.rows.forEach((r, i) => {
    const isIntern = r.kind === 'internship'
    styleStripe(ws.addRow([
      fmtDate(r.shift_date),
      r.hours,
      isIntern ? 'התלמדות' : r.rate,
      isIntern ? '' : Math.round(r.total_paid),
    ]), i)
  })

  styleHeader(ws.addRow(['סה"כ', '', '', Math.round(report.total_paid)]))
}

// One report or many, stacked one section under the other on a single sheet.
export async function downloadWorkerReportExcel(reports, from, to) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('דוח טיפים')
  // A frozen header only makes sense when there is exactly one header.
  ws.views = reports.length === 1
    ? [{ rightToLeft: true, state: 'frozen', ySplit: 5 }]
    : [{ rightToLeft: true }]

  reports.forEach((r, i) => {
    if (i > 0) ws.addRow([])
    writeWorkerSection(ws, r, from, to)
  })

  ws.columns = [
    { width: 12 },
    { width: 10, style: { numFmt: '0.00' } },
    { width: 18, style: { numFmt: '#,##0.00 ₪' } },
    { width: 18, style: { numFmt: '#,##0.00 ₪' } },
  ]

  const name = reports.length === 1 ? safeName(reports[0].full_name) : 'all'
  triggerDownload(
    await wb.xlsx.writeBuffer(),
    `report-${name}-${from ?? 'all'}.xlsx`,
  )
}

export async function downloadShiftReportExcel(shiftReport) {
  const { default: ExcelJS } = await import('exceljs')
  const periodMap = { morning: 'בוקר', evening: 'ערב' }
  const period = periodMap[shiftReport.period] ?? shiftReport.period
  const totalHours = shiftReport.workers
    .filter(w => w.strict_pay == null)
    .reduce((s, w) => s + w.hours_worked, 0)

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('דוח משמרת')
  ws.views = [{ rightToLeft: true, state: 'frozen', ySplit: 5 }]

  ws.addRow([`דוח משמרת — ${fmtDate(shiftReport.shift_date)} (${period})`])
  ws.mergeCells('A1:C1')
  ws.getCell('A1').font = { bold: true, size: 14 }

  ws.addRow(['סה"כ טיפים', `₪${shiftReport.total_tip_amount}`])
  ws.addRow(['סה"כ שעות', totalHours.toFixed(2)])
  ws.addRow([])

  styleHeader(ws.addRow(['עובד', 'שעות', 'חלק בטיפ (₪)']))

  shiftReport.workers.forEach((w, i) => {
    styleStripe(ws.addRow([w.full_name, w.hours_worked, Math.round(w.tip_share)]), i)
  })

  ws.columns = [
    { width: 20 },
    { width: 10, style: { numFmt: '0.00' } },
    { width: 16, style: { numFmt: '#,##0' } },
  ]

  triggerDownload(
    await wb.xlsx.writeBuffer(),
    `shift-${shiftReport.shift_date}-${shiftReport.period}.xlsx`,
  )
}
