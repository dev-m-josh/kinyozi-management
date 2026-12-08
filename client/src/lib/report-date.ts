export const formatReportDate = (value: unknown): string => {
  const date = parseReportDate(value)
  if (!date) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'short',
  }).format(date)
}

export const formatReportTimestamp = (value: unknown): string => {
  const date = parseReportTimestamp(value)
  if (!date) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date)
}

export const formatReportPeriod = (value: unknown): string => {
  if (typeof value !== 'string' && typeof value !== 'number') return 'Date unavailable'
  const text = String(value).trim()
  if (!text) return 'Date unavailable'

  if (/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(text)) {
    return text.includes('T') ? formatReportTimestamp(text) : formatReportDate(text)
  }

  return text
}

const parseReportDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null

  const dateOnly = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text)
  if (dateOnly) {
    const year = Number(dateOnly[1])
    const month = Number(dateOnly[2])
    const day = Number(dateOnly[3])
    const check = new Date(Date.UTC(year, month - 1, day, 12))
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return null
    }
    const date = new Date(`${text}T12:00:00+03:00`)
    return Number.isNaN(date.getTime()) ? null : date
  }

  if (/^\d{4}-/.test(text)) return parseReportTimestamp(text)
  return null
}

const parseReportTimestamp = (value: unknown): Date | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = typeof value === 'string' ? value.trim() : ''
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  if (typeof value === 'string' && (!text || !/^\d{4}-/.test(text))) return null

  const date = typeof value === 'number' ? new Date(value) : new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}
