import { describe, expect, it } from 'vitest'
import { formatReportDate, formatReportPeriod, formatReportTimestamp } from './report-date'

describe('report date formatting', () => {
  it('formats normal date-only values consistently', () => {
    expect(formatReportDate('2026-12-07')).toBe('07/12/2026')
  })

  it('formats ISO timestamps in Africa/Nairobi', () => {
    expect(formatReportTimestamp('2026-12-07T10:30:00Z')).not.toBe('Date unavailable')
  })

  it('handles missing and invalid values safely', () => {
    expect(formatReportDate(null)).toBe('Date unavailable')
    expect(formatReportDate(undefined)).toBe('Date unavailable')
    expect(formatReportDate('')).toBe('Date unavailable')
    expect(formatReportDate('not-a-date')).toBe('Date unavailable')
    expect(formatReportDate('2026-13-40')).toBe('Date unavailable')
  })

  it('supports chart period strings and category labels', () => {
    expect(formatReportPeriod('2026-12-07')).toBe('07/12/2026')
    expect(formatReportPeriod('2026-12-07T10:30:00Z')).not.toBe('Date unavailable')
    expect(formatReportPeriod('John Barber')).toBe('John Barber')
    expect(formatReportPeriod('Rent & Premises')).toBe('Rent & Premises')
    expect(formatReportPeriod('2026-99-99')).toBe('Date unavailable')
  })

  it('handles missing period values', () => {
    expect(formatReportPeriod(null)).toBe('Date unavailable')
    expect(formatReportPeriod(undefined)).toBe('Date unavailable')
    expect(formatReportPeriod('')).toBe('Date unavailable')
  })
})
