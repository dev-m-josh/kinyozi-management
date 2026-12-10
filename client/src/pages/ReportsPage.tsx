import { Component, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { api, type UserRole } from '../lib/api'
import { formatReportDate, formatReportPeriod, formatReportTimestamp } from '../lib/report-date'

type ReportTab = 'overview' | 'sales' | 'barbers' | 'expenses' | 'payments' | 'customers' | 'salary';
type DatePreset = 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'this-year' | 'custom';
type ReportRow = Record<string, string | number | null>

type ReportResponse = {
  role: UserRole
  businessName: string | null
  range: { from: string | null; to: string | null }
  sales: {
    metrics: Record<string, string | number>
    trend: Array<{ period: string; revenue: string; sale_count: number }>
    byService: Array<{ service_name: string; service_count: number; revenue: string; sale_count: number; contribution_percent: string }>
    history: { rows: Array<Record<string, string | number | null>>; total: number; page: number; pageSize: number }
  }
  financial?: Record<string, string | number>
  barbers?: Array<{ user_id: string; barber_name: string; role: string; sale_count: number; service_count: number; revenue: string; average_sale_value: string }>
  payments?: { cash_total: string; cash_count: number; mpesa_total: string; mpesa_count: number; total: string }
  expenses?: {
    metrics: Record<string, string | number>
    byCategory: Array<{ category_id: string; category: string; amount: string; expense_count: number }>
    trend: Array<{ period: string; total_expenses: string; salary_expenses: string; non_salary_expenses: string }>
    history: { rows: Array<Record<string, string | number | null>>; total: number; page: number; pageSize: number }
  }
  salary: {
    total: string
    paymentCount: number
    byBarber?: Array<{ barber_id: string; barber_name: string; payment_count: number; amount: string }>
    trend?: Array<{ period: string; amount: string; payment_count: number }>
    history: Array<Record<string, string | number | null>>
  }
  customers?: {
    registered_customers: number;
    new_customers: number;
    returning_customers: number;
    mostFrequent: Array<{ customer_name: string; visits: number; spending: string; last_visit: string; }>;
  };
}

const todayInNairobi = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
const shiftDate = (date: string, days: number) => {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}
const money = (value: string | number | null | undefined) =>
  Number(value ?? 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const formatDate = (value: unknown) => formatReportDate(value)
const formatTimestamp = (value: unknown) => formatReportTimestamp(value)
const formatPeriod = (value: unknown) => formatReportPeriod(value)
const currencyTick = (value: number) => `KSh ${Intl.NumberFormat('en-KE', { notation: 'compact' }).format(value)}`
const chartColors = ['#2d6142', '#b2864e', '#6087a7', '#8a6d9e', '#4b9185', '#bd6b47', '#718755', '#6f7c8f', '#ca9f43', '#a65454']

function dateRangeForPreset(preset: DatePreset): { from: string; to: string } {
  const today = todayInNairobi()
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay()
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday
  const thisMonday = shiftDate(today, mondayOffset)
  if (preset === 'today') return { from: today, to: today }
  if (preset === 'yesterday') return { from: shiftDate(today, -1), to: shiftDate(today, -1) }
  if (preset === 'this-week') return { from: thisMonday, to: today }
  if (preset === 'last-week') return { from: shiftDate(thisMonday, -7), to: shiftDate(thisMonday, -1) }
  if (preset === 'this-month') return { from: `${today.slice(0, 7)}-01`, to: today }
  if (preset === 'last-month') {
    const firstOfThisMonth = `${today.slice(0, 7)}-01`
    const lastMonthEnd = shiftDate(firstOfThisMonth, -1)
    return { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd }
  }
  if (preset === 'this-year') return { from: `${today.slice(0, 4)}-01-01`, to: today }
  return { from: '', to: '' }
}

function MetricCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return <article className="report-metric-card">
    <span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}
  </article>
}

function ChartPanel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="report-chart-panel"><h2>{title}</h2><div className="report-chart">{children}</div></section>
}

function ReportTable({ columns, rows, emptyMessage = 'No records for this date range.' }: {
  columns: Array<{ key: string; label: string; format?: (value: string | number | null) => string }>
  rows: ReportRow[]
  emptyMessage?: string
}) {
  if (!rows.length) return <div className="empty-state">{emptyMessage}</div>
  return <div className="table-wrap">
    <table className="report-table">
      <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={String(row.id ?? row.sale_number ?? row.period ?? index)}>
        {columns.map((column) => {
          const value = row[column.key] ?? '—'
          return <td key={column.key} data-label={column.label}>{column.format ? column.format(value as string | number | null) : String(value)}</td>
        })}
      </tr>)}</tbody>
    </table>
  </div>
}

function ChartTooltip({ active, payload, label }: {
  active?: boolean
  payload?: Array<{ name?: string; value?: unknown; color?: string }>
  label?: unknown
}) {
  if (!active || !payload?.length) return null
  const validLabel = label === null || label === undefined || label === '' ? null : String(label)
  const validPayload = payload.filter((item) => item.value !== null && item.value !== undefined && item.value !== '')
  return <div className="report-tooltip">
    {validLabel && <strong>{formatPeriod(validLabel)}</strong>}
    {validPayload.map((item, index) => {
      const numericValue = typeof item.value === 'number'
        ? item.value
        : typeof item.value === 'string' && item.value.trim() !== '' && Number.isFinite(Number(item.value))
          ? Number(item.value)
          : null
      return <span key={`${item.name ?? 'Value'}-${index}`} style={{ color: item.color }}>
        {item.name ?? 'Value'}: {numericValue === null ? 'Value unavailable' : `KSh ${money(numericValue)}`}
      </span>
    })}
  </div>
}

function rowsForTab(data: ReportResponse, tab: ReportTab): { columns: string[]; rows: ReportRow[] } {
  if (tab === 'sales') return {
    columns: ['Sale', 'Date', 'Customer', 'Service', 'Barber', 'Payment method', 'Amount'],
    rows: data.sales.history.rows.map((row) => ({
      Sale: row.sale_number,
      Date: typeof row.sold_at === 'string' ? formatTimestamp(row.sold_at) : row.sold_at,
      Customer: row.customer_name,
      Service: `${row.service_name} × ${row.quantity}`,
      Barber: row.barber_name,
      'Payment method': row.payment_method,
      Amount: `KSh ${money(row.amount)}`,
    })),
  }
  if (tab === 'barbers') return {
    columns: ['Barber', 'Role', 'Services performed', 'Sales', 'Service revenue', 'Average sale value'],
    rows: (data.barbers ?? []).map((row) => ({
      Barber: row.barber_name, Role: row.role === 'OWNER' ? 'Owner' : 'Employed barber',
      'Services performed': row.service_count, Sales: row.sale_count,
      'Service revenue': `KSh ${money(row.revenue)}`, 'Average sale value': `KSh ${money(row.average_sale_value)}`,
    })),
  }
  if (tab === 'expenses') return {
    columns: ['Date', 'Title', 'Category', 'Description', 'Payment method', 'Amount', 'Recorded by'],
    rows: (data.expenses?.history.rows ?? []).map((row) => ({
      Date: typeof row.expense_date === 'string' ? formatDate(row.expense_date) : row.expense_date,
      Title: row.title, Category: row.category, Description: row.description,
      'Payment method': row.payment_method, Amount: `KSh ${money(row.amount)}`, 'Recorded by': row.recorded_by,
    })),
  }
  if (tab === 'salary') return {
    columns: ['Payment date', 'Barber', 'Work date', 'Type', 'Amount', 'Recorded by', 'Notes'],
    rows: data.salary.history.map((row) => ({
      'Payment date': typeof row.paid_date === 'string' ? formatDate(row.paid_date) : row.paid_date,
      Barber: row.barber_name, 'Work date': typeof row.work_date === 'string' ? formatDate(row.work_date) : row.work_date,
      Type: row.entry_type, Amount: `KSh ${money(row.amount)}`, 'Recorded by': row.recorded_by, Notes: row.notes,
    })),
  }
  if (tab === 'payments') return {
    columns: ['Method', 'Amount', 'Transactions'],
    rows: [
      { Method: 'Cash (received)', Amount: `KSh ${money(data.payments?.cash_total)}`, Transactions: data.payments?.cash_count ?? 0 },
      { Method: 'M-Pesa (verified)', Amount: `KSh ${money(data.payments?.mpesa_total)}`, Transactions: data.payments?.mpesa_count ?? 0 },
    ],
  }
  if (tab === 'customers') return {
    columns: ['Customer', 'Visits', 'Spending', 'Last visit'],
    rows: (data.customers?.mostFrequent ?? []).map((row) => ({
      Customer: row.customer_name, Visits: row.visits, Spending: `KSh ${money(row.spending)}`,
      'Last visit': formatDate(row.last_visit),
    })),
  }
  return {
    columns: ['Metric', 'Value'],
    rows: Object.entries(data.role === 'OWNER' ? data.financial ?? {} : data.sales.metrics)
      .map(([metric, value]) => ({ Metric: metric, Value: String(value) })),
  }
}

class ReportsErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
    state = { hasError: false };

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error: Error) {
        console.error("Reports page rendering failed:", error);
    }

    retry = () => this.setState({ hasError: false });

    render() {
        if (this.state.hasError) {
            return (
                <div className="panel report-error-state" role="alert">
                    <h2>Reports could not be displayed</h2>
                    <p>One of the report values or charts could not be rendered. Your filters have been kept.</p>
                    <button type="button" className="primary-button" onClick={this.retry}>
                        Retry reports
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

function ReportsPageContent({ role }: { role: UserRole }) {
  const [preset, setPreset] = useState<DatePreset>('this-month')
  const initialRange = dateRangeForPreset('this-month')
  const [from, setFrom] = useState(initialRange.from)
  const [to, setTo] = useState(initialRange.to)
  const [tab, setTab] = useState<ReportTab>('overview')
  const [trend, setTrend] = useState<'day' | 'week' | 'month'>('day')
  const [serviceSort, setServiceSort] = useState<'revenue' | 'performed'>('revenue')
  const [barberProfileId, setBarberProfileId] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const query = useMemo(() => {
    const params = new URLSearchParams({ from, to, trend, serviceSort, search, page: String(page), pageSize: '25' })
    if (barberProfileId) params.set('barberProfileId', barberProfileId)
    return params.toString()
  }, [from, to, trend, serviceSort, search, page, barberProfileId])
  const report = useQuery({
    queryKey: ['reports', role, query],
    queryFn: () => api<ReportResponse>(`/reports?${query}`),
  })
  const barbers = useQuery({
    queryKey: ['barbers'],
    queryFn: () => api<{ barbers: Array<{ id: string; full_name: string }> }>('/barbers'),
    enabled: role === 'OWNER',
  })

  const tabs: Array<{ id: ReportTab; label: string }> =
      role === "OWNER"
          ? [
                { id: "overview", label: "Overview" },
                { id: "sales", label: "Sales" },
                { id: "barbers", label: "Barbers & services" },
                { id: "expenses", label: "Expenses" },
                { id: "payments", label: "Payments" },
                { id: "customers", label: "Customers" },
            ]
          : [
                { id: "overview", label: "Overview" },
                { id: "sales", label: "My sales" },
                { id: "salary", label: "My salary" },
            ];
  const data = report.data
  const salesMetrics = data?.sales.metrics ?? {}
  const expenseMetrics = data?.expenses?.metrics ?? {}
  const paymentData = data?.payments
  const revenueExpenseTrend = useMemo(() => {
    const salesByPeriod = new Map((data?.sales.trend ?? []).map((row) => [row.period, row]))
    const expensesByPeriod = new Map((data?.expenses?.trend ?? []).map((row) => [row.period, row]))
    return [...new Set([...salesByPeriod.keys(), ...expensesByPeriod.keys()])]
      .sort()
      .map((period) => {
      const salesRow = salesByPeriod.get(period)
      const expenseRow = expensesByPeriod.get(period)
      return {
        period,
        revenue: salesRow?.revenue ?? '0',
        total_expenses: expenseRow?.total_expenses ?? '0',
      }
    })
  }, [data?.expenses?.trend, data?.sales.trend])

  const changePreset = (next: DatePreset) => {
    setPreset(next)
    if (next !== 'custom') {
      const range = dateRangeForPreset(next)
      setFrom(range.from)
      setTo(range.to)
    }
    setPage(1)
  }
  const updateDate = (which: 'from' | 'to', value: string) => {
    setPreset('custom')
    setPage(1)
    if (which === 'from') setFrom(value)
    else setTo(value)
  }

  const exportRows = async () => {
    if (!data) return
    const csvRows = rowsForTab(data, tab)
    const metadata = [
      ['Business', data.businessName ?? 'KinyoziPro'],
      ['Report', tabs.find((item) => item.id === tab)?.label ?? 'Overview'],
      ['Date range', `${from} to ${to}`],
      ['Generated', formatTimestamp(new Date().toISOString())],
      ['Barber filter', barbers.data?.barbers.find((item) => item.id === barberProfileId)?.full_name ?? 'All barbers'],
      [],
    ]
    return { csvRows, metadata }
  }

  const exportCsv = async () => {
    const exported = await exportRows()
    if (!exported) return
    const cells = [...exported.metadata, exported.csvRows.columns, ...exported.csvRows.rows.map((row) =>
      exported.csvRows.columns.map((column) => row[column] ?? ''),
    )]
    const escapeCell = (value: unknown) => {
      let text = String(value ?? '')
      if (/^[=+@]/.test(text) || (/^-\D/.test(text))) text = `'${text}`
      return `"${text.replaceAll('"', '""')}"`
    }
    const blob = new Blob([cells.map((row) => row.map(escapeCell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `kinyozipro-${tab}-report-${from}-to-${to}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportPdf = async () => {
    const exported = await exportRows()
    if (!exported) return
    const doc = new jsPDF({ orientation: 'landscape' })
    doc.setFontSize(16)
    doc.text(data?.businessName ?? 'KinyoziPro', 14, 16)
    doc.setFontSize(11)
    doc.text(`${tabs.find((item) => item.id === tab)?.label ?? 'Overview'} report`, 14, 23)
    doc.setFontSize(9)
    doc.text(`Range: ${from} to ${to} · Generated: ${formatTimestamp(new Date().toISOString())}`, 14, 29)
    autoTable(doc, {
      startY: 35,
      head: [exported.csvRows.columns],
      body: exported.csvRows.rows.map((row) => exported.csvRows.columns.map((column) => String(row[column] ?? '—'))),
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [32, 53, 42] },
    })
    doc.save(`kinyozipro-${tab}-report-${from}-to-${to}.pdf`)
  }

  return (
      <div className="page-stack reports-page">
          <header className="page-heading">
              <div>
                  <p className="eyebrow">Business performance and analytics</p>
                  <h1>Reports</h1>
              </div>
              <div className="report-export-actions">
                  <button className="secondary-button" type="button" onClick={exportCsv} disabled={!data}>
                      Export CSV
                  </button>
                  <button className="secondary-button" type="button" onClick={exportPdf} disabled={!data}>
                      Export PDF
                  </button>
              </div>
          </header>

          <section className="report-filter-panel">
              <div className="report-preset-row" role="group" aria-label="Report date presets">
                  {(
                      [
                          ["today", "Today"],
                          ["yesterday", "Yesterday"],
                          ["this-week", "This week"],
                          ["last-week", "Last week"],
                          ["this-month", "This month"],
                          ["last-month", "Last month"],
                          ["this-year", "This year"],
                      ] as Array<[DatePreset, string]>
                  ).map(([value, label]) => (
                      <button
                          type="button"
                          className={preset === value ? "active" : ""}
                          key={value}
                          onClick={() => changePreset(value)}
                      >
                          {label}
                      </button>
                  ))}
                  <button
                      type="button"
                      className={preset === "custom" ? "active" : ""}
                      onClick={() => setPreset("custom")}
                  >
                      Custom range
                  </button>
              </div>
              <div className="report-filter-fields">
                  <label>
                      From
                      <input
                          type="date"
                          value={from}
                          max={to || undefined}
                          onChange={(event) => updateDate("from", event.target.value)}
                      />
                  </label>
                  <label>
                      To
                      <input
                          type="date"
                          value={to}
                          min={from || undefined}
                          onChange={(event) => updateDate("to", event.target.value)}
                      />
                  </label>
                  {role === "OWNER" && (
                      <label>
                          Barber
                          <select
                              value={barberProfileId}
                              onChange={(event) => {
                                  setBarberProfileId(event.target.value);
                                  setPage(1);
                              }}
                          >
                              <option value="">All performers</option>
                              {barbers.data?.barbers.map((barber) => (
                                  <option key={barber.id} value={barber.id}>
                                      {barber.full_name}
                                  </option>
                              ))}
                          </select>
                      </label>
                  )}
                  {(tab === "sales" || tab === "expenses") && (
                      <label className="report-search">
                          Search
                          <input
                              type="search"
                              value={search}
                              placeholder="Search reports…"
                              onChange={(event) => {
                                  setSearch(event.target.value);
                                  setPage(1);
                              }}
                          />
                      </label>
                  )}
              </div>
          </section>

          <nav className="report-tabs" aria-label="Report sections">
              {tabs.map((item) => (
                  <button
                      key={item.id}
                      type="button"
                      className={tab === item.id ? "active" : ""}
                      onClick={() => {
                          setTab(item.id);
                          setPage(1);
                      }}
                  >
                      {item.label}
                  </button>
              ))}
          </nav>

          {report.isPending ? (
              <div className="panel empty-state">Loading reports…</div>
          ) : report.error ? (
              <div className="error-banner" role="alert">
                  {report.error.message}
              </div>
          ) : (
              data && (
                  <>
                      {(tab === "overview" || tab === "sales" || tab === "barbers") && (
                          <div className="report-metrics-grid">
                              {role === "OWNER" && !barberProfileId ? (
                                  <>
                                      <MetricCard
                                          label="Gross sales"
                                          value={`KSh ${money(data.financial?.gross_sales)}`}
                                      />
                                      <MetricCard label="Net sales" value={`KSh ${money(data.financial?.net_sales)}`} />
                                      <MetricCard
                                          label="Total expenses"
                                          value={`KSh ${money(expenseMetrics.total_expenses)}`}
                                          note={`${expenseMetrics.expense_count ?? 0} records`}
                                      />
                                      <MetricCard
                                          label="Salary expenses"
                                          value={`KSh ${money(expenseMetrics.salary_expenses)}`}
                                      />
                                      <MetricCard
                                          label="Non-salary expenses"
                                          value={`KSh ${money(expenseMetrics.non_salary_expenses)}`}
                                      />
                                      <MetricCard
                                          label="Operating result"
                                          value={`KSh ${money(data.financial?.netOperatingResult)}`}
                                          note="Net sales less total expenses"
                                      />
                                      <MetricCard label="Sales" value={String(salesMetrics.sale_count ?? 0)} />
                                      <MetricCard
                                          label="Customers served"
                                          value={String(salesMetrics.customers_served ?? 0)}
                                      />
                                      <MetricCard
                                          label="Average sale"
                                          value={`KSh ${money(salesMetrics.average_sale_value)}`}
                                      />
                                  </>
                              ) : (
                                  <>
                                      <MetricCard
                                          label="Personal service revenue"
                                          value={`KSh ${money(salesMetrics.personal_service_revenue)}`}
                                      />
                                      <MetricCard
                                          label="Sales with your services"
                                          value={String(salesMetrics.sale_count ?? 0)}
                                      />
                                      <MetricCard
                                          label="Customers served"
                                          value={String(salesMetrics.customers_served ?? 0)}
                                      />
                                      <MetricCard
                                          label="Average service sale"
                                          value={`KSh ${money(salesMetrics.average_sale_value)}`}
                                      />
                                      <MetricCard
                                          label="Salary payments"
                                          value={`KSh ${money(data.salary.total)}`}
                                          note={`${data.salary.paymentCount} payments`}
                                      />
                                  </>
                              )}
                          </div>
                      )}

                      {(tab === "overview" || tab === "sales") && (
                          <section className="report-section-grid">
                              <ChartPanel title="Sales trend">
                                  <div className="report-chart-control">
                                      <label>
                                          Group by
                                          <select
                                              value={trend}
                                              onChange={(event) => setTrend(event.target.value as typeof trend)}
                                          >
                                              <option value="day">Daily</option>
                                              <option value="week">Weekly</option>
                                              <option value="month">Monthly</option>
                                          </select>
                                      </label>
                                  </div>
                                  <ResponsiveContainer width="100%" height="100%">
                                      <LineChart
                                          data={data.sales.trend}
                                          margin={{ top: 10, right: 12, bottom: 4, left: 12 }}
                                      >
                                          <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                          <XAxis
                                              dataKey="period"
                                              tickFormatter={formatPeriod}
                                              tick={{ fontSize: 10 }}
                                          />
                                          <YAxis tickFormatter={currencyTick} tick={{ fontSize: 10 }} />
                                          <Tooltip content={<ChartTooltip />} />
                                          <Line
                                              name="Sales"
                                              type="monotone"
                                              dataKey="revenue"
                                              stroke="#2d6142"
                                              strokeWidth={2.5}
                                              dot={false}
                                          />
                                      </LineChart>
                                  </ResponsiveContainer>
                              </ChartPanel>
                              {role === "OWNER" && (
                                  <ChartPanel title="Revenue vs expenses">
                                      <ResponsiveContainer width="100%" height="100%">
                                          <ComposedChart
                                              data={revenueExpenseTrend}
                                              margin={{ top: 10, right: 12, bottom: 4, left: 12 }}
                                          >
                                              <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                              <XAxis
                                                  dataKey="period"
                                                  tickFormatter={formatPeriod}
                                                  tick={{ fontSize: 10 }}
                                              />
                                              <YAxis tickFormatter={currencyTick} tick={{ fontSize: 10 }} />
                                              <Tooltip content={<ChartTooltip />} />
                                              <Legend />
                                              <Bar
                                                  name="Expenses"
                                                  dataKey="total_expenses"
                                                  fill="#b2864e"
                                                  radius={[4, 4, 0, 0]}
                                              />
                                              <Line
                                                  name="Sales revenue"
                                                  dataKey="revenue"
                                                  stroke="#2d6142"
                                                  strokeWidth={2}
                                                  dot={false}
                                              />
                                          </ComposedChart>
                                      </ResponsiveContainer>
                                  </ChartPanel>
                              )}
                          </section>
                      )}

                      {(tab === "overview" || tab === "barbers") && role === "OWNER" && (
                          <section className="report-section-grid">
                              <ChartPanel title="Service revenue by performer">
                                  <ResponsiveContainer width="100%" height="100%">
                                      <BarChart
                                          data={data.barbers ?? []}
                                          margin={{ top: 10, right: 12, bottom: 36, left: 12 }}
                                      >
                                          <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                          <XAxis
                                              dataKey="barber_name"
                                              interval={0}
                                              angle={-20}
                                              textAnchor="end"
                                              tick={{ fontSize: 9 }}
                                          />
                                          <YAxis tickFormatter={currencyTick} tick={{ fontSize: 10 }} />
                                          <Tooltip content={<ChartTooltip />} />
                                          <Bar
                                              name="Service revenue"
                                              dataKey="revenue"
                                              fill="#2d6142"
                                              radius={[4, 4, 0, 0]}
                                          />
                                      </BarChart>
                                  </ResponsiveContainer>
                              </ChartPanel>
                              <ChartPanel title="Popular services">
                                  <div className="report-chart-control">
                                      <label>
                                          Sort by
                                          <select
                                              value={serviceSort}
                                              onChange={(event) =>
                                                  setServiceSort(event.target.value as typeof serviceSort)
                                              }
                                          >
                                              <option value="revenue">Highest revenue</option>
                                              <option value="performed">Most performed</option>
                                          </select>
                                      </label>
                                  </div>
                                  <ResponsiveContainer width="100%" height="100%">
                                      <BarChart
                                          data={data.sales.byService.slice(0, 10)}
                                          layout="vertical"
                                          margin={{ top: 4, right: 18, bottom: 4, left: 12 }}
                                      >
                                          <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                          <XAxis type="number" tickFormatter={currencyTick} tick={{ fontSize: 9 }} />
                                          <YAxis
                                              type="category"
                                              dataKey="service_name"
                                              width={95}
                                              tick={{ fontSize: 9 }}
                                          />
                                          <Tooltip content={<ChartTooltip />} />
                                          <Bar name="Revenue" dataKey="revenue" fill="#b2864e" radius={[0, 4, 4, 0]} />
                                      </BarChart>
                                  </ResponsiveContainer>
                              </ChartPanel>
                          </section>
                      )}

                      {(tab === "overview" || tab === "expenses") && role === "OWNER" && (
                          <section className="report-section-grid">
                              <ChartPanel title="Expenses by category">
                                  <ResponsiveContainer width="100%" height="100%">
                                      <BarChart
                                          data={data.expenses?.byCategory ?? []}
                                          margin={{ top: 10, right: 12, bottom: 40, left: 12 }}
                                      >
                                          <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                          <XAxis
                                              dataKey="category"
                                              interval={0}
                                              angle={-25}
                                              textAnchor="end"
                                              tick={{ fontSize: 8 }}
                                          />
                                          <YAxis tickFormatter={currencyTick} tick={{ fontSize: 10 }} />
                                          <Tooltip content={<ChartTooltip />} />
                                          <Bar name="Expenses" dataKey="amount" radius={[4, 4, 0, 0]}>
                                              {(data.expenses?.byCategory ?? []).map((row, index) => (
                                                  <Cell
                                                      key={row.category_id}
                                                      fill={chartColors[index % chartColors.length]}
                                                  />
                                              ))}
                                          </Bar>
                                      </BarChart>
                                  </ResponsiveContainer>
                              </ChartPanel>
                              <ChartPanel title="Expenses over time">
                                  <ResponsiveContainer width="100%" height="100%">
                                      <LineChart
                                          data={data.expenses?.trend ?? []}
                                          margin={{ top: 10, right: 12, bottom: 4, left: 12 }}
                                      >
                                          <CartesianGrid stroke="#edf0ea" strokeDasharray="3 3" />
                                          <XAxis
                                              dataKey="period"
                                              tickFormatter={formatPeriod}
                                              tick={{ fontSize: 10 }}
                                          />
                                          <YAxis tickFormatter={currencyTick} tick={{ fontSize: 10 }} />
                                          <Tooltip content={<ChartTooltip />} />
                                          <Line
                                              name="Total expenses"
                                              type="monotone"
                                              dataKey="total_expenses"
                                              stroke="#b2864e"
                                              strokeWidth={2.5}
                                              dot={false}
                                          />
                                          <Line
                                              name="Salary expenses"
                                              type="monotone"
                                              dataKey="salary_expenses"
                                              stroke="#8a6d9e"
                                              strokeWidth={2}
                                              dot={false}
                                          />
                                      </LineChart>
                                  </ResponsiveContainer>
                              </ChartPanel>
                          </section>
                      )}

                      {(tab === "overview" || tab === "payments") && role === "OWNER" && (
                          <section className="report-section-grid">
                              <ChartPanel title="Confirmed payments by method">
                                  {paymentData && Number(paymentData.total) > 0 ? (
                                      <ResponsiveContainer width="100%" height="100%">
                                          <PieChart>
                                              <Pie
                                                  data={[
                                                      { name: "Cash received", value: Number(paymentData.cash_total) },
                                                      {
                                                          name: "M-Pesa verified",
                                                          value: Number(paymentData.mpesa_total),
                                                      },
                                                  ].filter((item) => item.value > 0)}
                                                  dataKey="value"
                                                  nameKey="name"
                                                  innerRadius={55}
                                                  outerRadius={95}
                                                  paddingAngle={4}
                                                  label
                                              >
                                                  <Cell fill="#2d6142" />
                                                  <Cell fill="#b2864e" />
                                              </Pie>
                                              <Tooltip
                                                  formatter={(value) => {
                                                      const numericValue =
                                                          typeof value === "number"
                                                              ? value
                                                              : typeof value === "string" &&
                                                                  Number.isFinite(Number(value))
                                                                ? Number(value)
                                                                : null;
                                                      return numericValue === null
                                                          ? "Value unavailable"
                                                          : `KSh ${money(numericValue)}`;
                                                  }}
                                              />
                                              <Legend />
                                          </PieChart>
                                      </ResponsiveContainer>
                                  ) : (
                                      <div className="empty-state">No confirmed payments in this date range.</div>
                                  )}
                              </ChartPanel>
                              {paymentData && (
                                  <div className="report-metrics-grid report-payment-metrics">
                                      <MetricCard
                                          label="Cash received"
                                          value={`KSh ${money(paymentData.cash_total)}`}
                                          note={`${paymentData.cash_count} transactions`}
                                      />
                                      <MetricCard
                                          label="M-Pesa verified"
                                          value={`KSh ${money(paymentData.mpesa_total)}`}
                                          note={`${paymentData.mpesa_count} transactions`}
                                      />
                                      <MetricCard
                                          label="Cash contribution"
                                          value={`${Number(paymentData.total) ? ((Number(paymentData.cash_total) / Number(paymentData.total)) * 100).toFixed(1) : "0.0"}%`}
                                      />
                                      <MetricCard
                                          label="M-Pesa contribution"
                                          value={`${Number(paymentData.total) ? ((Number(paymentData.mpesa_total) / Number(paymentData.total)) * 100).toFixed(1) : "0.0"}%`}
                                      />
                                  </div>
                              )}
                          </section>
                      )}

                      {(tab === "overview" || tab === "customers") && role === "OWNER" && (
                          <section className="report-section-grid report-customer-summary">
                              <div className="report-metrics-grid">
                                  <MetricCard
                                      label="Registered customers"
                                      value={String(data.customers?.registered_customers ?? 0)}
                                  />
                                  <MetricCard
                                      label="New in period"
                                      value={String(data.customers?.new_customers ?? 0)}
                                  />
                                  <MetricCard
                                      label="Returning customers"
                                      value={String(data.customers?.returning_customers ?? 0)}
                                      note="2+ completed sales in this range"
                                  />
                              </div>
                              <ChartPanel title="Most frequent customers">
                                  <ReportTable
                                      columns={[
                                          { key: "customer_name", label: "Customer" },
                                          { key: "visits", label: "Visits" },
                                          {
                                              key: "spending",
                                              label: "Spending",
                                              format: (value) => `KSh ${money(value)}`,
                                          },
                                          {
                                              key: "last_visit",
                                              label: "Last visit",
                                              format: (value) => formatDate(String(value)),
                                          },
                                      ]}
                                      rows={(data.customers?.mostFrequent ?? []) as unknown as ReportRow[]}
                                  />
                              </ChartPanel>
                          </section>
                      )}
                      {(tab === "barbers" || (tab === "overview" && role === "OWNER")) && role === "OWNER" && (
                          <section className="report-panel">
                              <h2>Barber performance</h2>
                              <ReportTable
                                  columns={[
                                      { key: "barber_name", label: "Barber" },
                                      { key: "role", label: "Role" },
                                      { key: "service_count", label: "Services performed" },
                                      { key: "sale_count", label: "Sales" },
                                      {
                                          key: "revenue",
                                          label: "Service revenue",
                                          format: (value) => `KSh ${money(value)}`,
                                      },
                                      {
                                          key: "average_sale_value",
                                          label: "Average sale",
                                          format: (value) => `KSh ${money(value)}`,
                                      },
                                  ]}
                                  rows={(data.barbers ?? []) as unknown as ReportRow[]}
                                  emptyMessage="No completed services for this period."
                              />
                          </section>
                      )}

                      {(tab === "sales" || tab === "overview") && (
                          <section className="report-panel">
                              <div className="report-panel-heading">
                                  <h2>Sales detail</h2>
                                  {tab === "sales" && (
                                      <div className="report-chart-control">
                                          <label>
                                              Services sort
                                              <select
                                                  value={serviceSort}
                                                  onChange={(event) =>
                                                      setServiceSort(event.target.value as typeof serviceSort)
                                                  }
                                              >
                                                  <option value="revenue">Highest revenue</option>
                                                  <option value="performed">Most performed</option>
                                              </select>
                                          </label>
                                      </div>
                                  )}
                              </div>
                              <ReportTable
                                  columns={[
                                      { key: "sale_number", label: "Reference" },
                                      {
                                          key: "sold_at",
                                          label: "Date",
                                          format: (value) => formatTimestamp(String(value)),
                                      },
                                      { key: "customer_name", label: "Customer" },
                                      { key: "service_name", label: "Service" },
                                      { key: "barber_name", label: "Barber" },
                                      { key: "payment_method", label: "Method" },
                                      { key: "amount", label: "Amount", format: (value) => `KSh ${money(value)}` },
                                  ]}
                                  rows={data.sales.history.rows as ReportRow[]}
                                  emptyMessage="No completed sales in this date range."
                              />
                              {tab === "sales" && (
                                  <div className="report-table-footer">
                                      <span>
                                          {data.sales.history.total} service records · Page {page}
                                      </span>
                                      <div>
                                          <button
                                              className="secondary-button"
                                              disabled={page <= 1}
                                              onClick={() => setPage((value) => value - 1)}
                                          >
                                              Previous
                                          </button>
                                          <button
                                              className="secondary-button"
                                              disabled={page * data.sales.history.pageSize >= data.sales.history.total}
                                              onClick={() => setPage((value) => value + 1)}
                                          >
                                              Next
                                          </button>
                                      </div>
                                  </div>
                              )}
                          </section>
                      )}

                      {tab === "expenses" && role === "OWNER" && (
                          <section className="report-panel">
                              <div className="report-panel-heading">
                                  <h2>Expense records</h2>
                                  <span>{data.expenses?.history.total ?? 0} records</span>
                              </div>
                              <ReportTable
                                  columns={[
                                      {
                                          key: "expense_date",
                                          label: "Expense date",
                                          format: (value) => formatDate(String(value)),
                                      },
                                      { key: "title", label: "Title" },
                                      { key: "category", label: "Category" },
                                      { key: "description", label: "Description" },
                                      { key: "payment_method", label: "Payment" },
                                      { key: "amount", label: "Amount", format: (value) => `KSh ${money(value)}` },
                                      { key: "recorded_by", label: "Recorded by" },
                                  ]}
                                  rows={(data.expenses?.history.rows ?? []) as ReportRow[]}
                              />
                              <div className="report-table-footer">
                                  <span>Page {page}</span>
                                  <div>
                                      <button
                                          className="secondary-button"
                                          disabled={page <= 1}
                                          onClick={() => setPage((value) => value - 1)}
                                      >
                                          Previous
                                      </button>
                                      <button
                                          className="secondary-button"
                                          disabled={
                                              page * (data.expenses?.history.pageSize ?? 25) >=
                                              (data.expenses?.history.total ?? 0)
                                          }
                                          onClick={() => setPage((value) => value + 1)}
                                      >
                                          Next
                                      </button>
                                  </div>
                              </div>
                          </section>
                      )}

                      {tab === "barbers" && role === "OWNER" && (
                          <section className="report-panel">
                              <h2>Sales by service</h2>
                              <ReportTable
                                  columns={[
                                      { key: "service_name", label: "Service" },
                                      { key: "service_count", label: "Times performed" },
                                      { key: "sale_count", label: "Sales" },
                                      { key: "revenue", label: "Revenue", format: (value) => `KSh ${money(value)}` },
                                      {
                                          key: "contribution_percent",
                                          label: "Contribution",
                                          format: (value) => `${value}%`,
                                      },
                                  ]}
                                  rows={data.sales.byService as unknown as ReportRow[]}
                              />
                          </section>
                      )}

                      {(tab === "overview" || tab === "expenses") && role === "OWNER" && (
                          <section className="report-panel">
                              <div className="report-panel-heading">
                                  <h2>Salary payments</h2>
                                  <span>
                                      KSh {money(data.salary.total)} · {data.salary.paymentCount} payments
                                  </span>
                              </div>
                              <ReportTable
                                  columns={[
                                      {
                                          key: "paid_date",
                                          label: "Payment date",
                                          format: (value) => formatDate(String(value)),
                                      },
                                      { key: "barber_name", label: "Barber" },
                                      {
                                          key: "work_date",
                                          label: "Work date",
                                          format: (value) => formatDate(String(value)),
                                      },
                                      { key: "entry_type", label: "Type" },
                                      { key: "amount", label: "Amount", format: (value) => `KSh ${money(value)}` },
                                      { key: "recorded_by", label: "Recorded by" },
                                      { key: "notes", label: "Notes" },
                                  ]}
                                  rows={data.salary.history as ReportRow[]}
                              />
                          </section>
                      )}

                      {tab === "salary" && role === "BARBER" && (
                          <section className="report-panel">
                              <h2>My salary history</h2>
                              <p className="report-salary-total">
                                  Salary payments in range: <strong>KSh {money(data.salary.total)}</strong> ·{" "}
                                  {data.salary.paymentCount} payment records
                              </p>
                              <ReportTable
                                  columns={[
                                      {
                                          key: "paid_date",
                                          label: "Payment date",
                                          format: (value) => formatDate(String(value)),
                                      },
                                      {
                                          key: "work_date",
                                          label: "Work date",
                                          format: (value) => formatDate(String(value)),
                                      },
                                      { key: "entry_type", label: "Type" },
                                      { key: "amount", label: "Amount paid", format: (value) => `KSh ${money(value)}` },
                                      { key: "recorded_by", label: "Recorded by" },
                                      { key: "notes", label: "Notes" },
                                  ]}
                                  rows={data.salary.history as ReportRow[]}
                                  emptyMessage="No salary payments in this date range."
                              />
                          </section>
                      )}
                  </>
              )
          )}

          <p className="report-definition-note">
              Sales use completed transactions and historical sale-item prices. Payment totals include only cash marked
              received and M-Pesa marked verified. Salary costs are included once in total expenses.{" "}
          </p>
      </div>
  );
}

export function ReportsPage({ role }: { role: UserRole }) {
  return <ReportsErrorBoundary>
    <ReportsPageContent role={role} />
  </ReportsErrorBoundary>
}
