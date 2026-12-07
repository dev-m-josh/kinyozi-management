import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Modal } from '../components/Modal'
import {
  api,
  type Barber,
  type Expense,
  type ExpenseCategory,
  type ExpenseSummary,
  type SalaryPayment,
  type UserRole,
} from '../lib/api'

const expenseSchema = z.object({
  title: z.string().trim().min(1, 'Enter an expense title').max(160),
  categoryId: z.string().uuid('Select a category'),
  expenseType: z.enum(['OPERATING', 'INVENTORY_PURCHASE', 'SALARY']),
  description: z.string().trim().min(1, 'Enter a description').max(2000),
  amount: z.number().finite().min(-9999999999.99).max(9999999999.99),
  expenseDate: z.string().min(1, 'Select an expense date'),
  paymentMethod: z.enum(['CASH', 'M_PESA']),
  barberId: z.string().uuid().or(z.literal('')),
  workDate: z.string(),
  entryType: z.enum(['STANDARD', 'ADDITIONAL', 'ADJUSTMENT', 'REVERSAL']).or(z.literal('')),
}).superRefine((value, context) => {
  if (value.expenseType === 'SALARY') {
    if (value.amount === 0) context.addIssue({ code: 'custom', path: ['amount'], message: 'Salary amount cannot be zero' })
    if (['STANDARD', 'ADDITIONAL'].includes(value.entryType) && value.amount <= 0) {
      context.addIssue({ code: 'custom', path: ['amount'], message: 'Amount must be greater than zero' })
    }
    if (!value.barberId) context.addIssue({ code: 'custom', path: ['barberId'], message: 'Select an employed barber' })
    if (!value.workDate) context.addIssue({ code: 'custom', path: ['workDate'], message: 'Select the work date' })
  } else if (value.amount <= 0) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'Amount must be greater than zero' })
  }
})
type ExpenseForm = z.infer<typeof expenseSchema>

const salarySchema = z.object({
  barberId: z.string().uuid('Select a barber'),
  entryType: z.enum(['STANDARD', 'ADDITIONAL', 'ADJUSTMENT']),
  amount: z.number().finite().min(-9999999999.99).max(9999999999.99),
  paidDate: z.string().min(1, 'Select a payment date'),
  workDate: z.string().min(1, 'Select the work date'),
  method: z.enum(['CASH', 'M_PESA']),
  notes: z.string().trim().min(1, 'Enter a description of the salary payment').max(2000),
}).superRefine((value, context) => {
  if (value.entryType === 'ADJUSTMENT' && value.amount === 0) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'Adjustment amount cannot be zero' })
  } else if (value.entryType !== 'ADJUSTMENT' && value.amount <= 0) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'Amount must be greater than zero' })
  }
  if (value.entryType !== 'STANDARD' && !value.notes) {
    context.addIssue({ code: 'custom', path: ['notes'], message: 'An explanation is required' })
  }
})
type SalaryForm = z.infer<typeof salarySchema>

const today = () => {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
const money = (value: string | number) =>
  Number(value).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
}).format(new Date(`${value.slice(0, 10)}T12:00:00+03:00`))
const dateTimeLabel = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value))

function ExpensePeriodTable({
  title,
  rows,
  periodType,
}: {
  title: string
  rows: ExpenseSummary['daily']
  periodType: 'day' | 'week' | 'month' | 'sixMonths' | 'year'
}) {
  const formatPeriod = (period: string) => {
    if (periodType === 'sixMonths') {
      const start = new Date(`${period.slice(0, 10)}T12:00:00+03:00`)
      const end = new Date(start)
      end.setMonth(end.getMonth() + 6)
      end.setDate(0)
      return `${dateLabel(period)} – ${dateLabel(end.toISOString().slice(0, 10))}`
    }
    if (periodType === 'month') {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Nairobi',
        month: 'long',
        year: 'numeric',
      }).format(new Date(`${period.slice(0, 10)}T12:00:00+03:00`))
    }
    if (periodType === 'year') return period.slice(0, 4)
    if (periodType === 'week') {
      const end = new Date(`${period.slice(0, 10)}T12:00:00+03:00`)
      end.setDate(end.getDate() + 6)
      return `${dateLabel(period)} – ${dateLabel(end.toISOString().slice(0, 10))}`
    }
    return dateLabel(period)
  }

  return (
    <section>
      <h2>{title}</h2>
      {!rows.length ? <p className="expenses-no-periods">No expenses in this date range.</p>
        : <div className="table-wrap"><table>
          <thead><tr><th>Period</th><th>Expenses</th><th>Total</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.period}>
              <td>{formatPeriod(row.period)}</td><td>{row.expense_count}</td><td>KSh {money(row.amount)}</td>
            </tr>
          ))}</tbody>
        </table></div>}
    </section>
  )
}

function ExpenseCategoryChart({ rows }: { rows: ExpenseSummary['totalsByCategory'] }) {
  const maxAmount = Math.max(0, ...rows.map((row) => Math.abs(Number(row.amount))))

  return (
    <section className="expense-category-chart">
      <div className="expense-category-chart-heading">
        <h2>Expenses by category</h2>
        <p>Bar heights are relative to the largest category total in this view.</p>
      </div>
      {!rows.length ? <p className="expenses-no-periods">No category totals for this date range.</p>
        : <ul className="expense-category-bars">
          {rows.map((row) => {
            const amount = Number(row.amount)
            const percentage = maxAmount ? Math.abs(amount) / maxAmount * 100 : 0
            const isNegative = amount < 0

            return (
              <li className="expense-category-bar-row" key={row.category_id}>
                <strong className={`expense-category-bar-amount ${isNegative ? 'negative' : ''}`}>
                  KSh {money(row.amount)}
                </strong>
                <div
                  className={`expense-category-bar-track ${isNegative ? 'negative' : ''}`}
                  role="progressbar"
                  aria-label={`${row.category}: KSh ${money(row.amount)}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percentage}
                >
                  <div className="expense-category-bar-fill" style={{ height: `${percentage}%` }} />
                </div>
                <div className="expense-category-bar-label">
                  <strong>{row.category}</strong>
                  <span>{row.expense_count} {row.expense_count === 1 ? 'expense' : 'expenses'}</span>
                </div>
              </li>
            )
          })}
        </ul>}
      <p className="expense-category-chart-legend">
        Red bars indicate a negative net total, such as a salary reversal.
      </p>
    </section>
  )
}

export function ExpensesPage({ role }: { role: UserRole }) {
  const [section, setSection] = useState<'expenses' | 'salary'>('expenses')
  const [summaryPeriod, setSummaryPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'sixMonths' | 'yearly'>('monthly')
  const [formMode, setFormMode] = useState<'expense' | 'salary' | null>(null)
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null)
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null)
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [categoryFormOpen, setCategoryFormOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState<ExpenseCategory | null>(null)
  const [categoryName, setCategoryName] = useState('')
  const [categorySortOrder, setCategorySortOrder] = useState(0)
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [removeReceipt, setRemoveReceipt] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [reversing, setReversing] = useState<SalaryPayment | null>(null)
  const [reversalReason, setReversalReason] = useState('')
  const queryClient = useQueryClient()

  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  if (categoryId && section === 'expenses') params.set('categoryId', categoryId)
  const queryString = params.size ? `?${params}` : ''
  const expenses = useQuery({
    queryKey: ['expenses', queryString],
    queryFn: () => api<{ expenses: Expense[] }>(`/expenses${queryString}`),
    enabled: role === 'OWNER' && section === 'expenses',
  })
  const salaryPayments = useQuery({
    queryKey: ['salary-payments', queryString],
    queryFn: () => api<{ salaryPayments: SalaryPayment[] }>(`/expenses/salary${queryString}`),
    enabled: section === 'salary' || role === 'BARBER',
  })
  const barbers = useQuery({
    queryKey: ['barbers'],
    queryFn: () => api<{ barbers: Barber[] }>('/barbers'),
    enabled: role === 'OWNER' && (formMode === 'salary' || editingExpense?.expense_type === 'SALARY'),
  })
  const categories = useQuery({
    queryKey: ['expense-categories'],
    queryFn: () => api<{ categories: ExpenseCategory[] }>('/expenses/categories'),
    enabled: role === 'OWNER',
  })
  const summary = useQuery({
    queryKey: ['expense-summary', queryString],
    queryFn: () => api<ExpenseSummary>(`/expenses/summary${queryString}`),
    enabled: role === 'OWNER' && section === 'expenses',
  })
  const expenseForm = useForm<ExpenseForm>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      title: '', categoryId: '', expenseType: 'OPERATING',
      description: '', amount: 0, expenseDate: today(), paymentMethod: 'CASH',
      barberId: '', workDate: '', entryType: '',
    },
  })
  const salaryForm = useForm<SalaryForm>({
    resolver: zodResolver(salarySchema),
    defaultValues: {
      barberId: '', entryType: 'STANDARD', amount: 0, paidDate: today(),
      workDate: today(), method: 'CASH', notes: '',
    },
  })
  const salaryEntryType = useWatch({ control: salaryForm.control, name: 'entryType' })

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['expenses'] }),
      queryClient.invalidateQueries({ queryKey: ['salary-payments'] }),
    ])
  }
  const saveExpense = useMutation({
    mutationFn: ({ values, expenseId }: { values: ExpenseForm; expenseId: string | null }) => {
      const body = new FormData()
      Object.entries(values).forEach(([key, value]) => {
        if (key === 'entryType' && !value) return
        body.append(key, String(value))
      })
      body.append('removeReceipt', String(removeReceipt))
      if (receiptFile) body.append('receipt', receiptFile)
      return api(expenseId ? `/expenses/${expenseId}` : '/expenses', {
        method: expenseId ? 'PATCH' : 'POST',
        body,
      })
    },
    onSuccess: async () => {
      await refresh()
      await queryClient.invalidateQueries({ queryKey: ['expense-summary'] })
      expenseForm.reset({
        title: '', categoryId: '', expenseType: 'OPERATING',
        description: '', amount: 0, expenseDate: today(), paymentMethod: 'CASH',
        barberId: '', workDate: '', entryType: '',
      })
      setReceiptFile(null)
      setRemoveReceipt(false)
      setEditingExpense(null)
      setFormMode(null)
    },
  })
  const saveCategory = useMutation({
    mutationFn: (values: { name: string; sortOrder: number }) =>
      api(`/expenses/categories${editingCategory ? `/${editingCategory.id}` : ''}`, {
        method: editingCategory ? 'PATCH' : 'POST',
        body: JSON.stringify(values),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['expense-categories'] })
      setEditingCategory(null)
      setCategoryFormOpen(false)
      setCategoryName('')
      setCategorySortOrder(0)
    },
  })
  const setCategoryActive = useMutation({
    mutationFn: ({ category, isActive }: { category: ExpenseCategory; isActive: boolean }) =>
      api(`/expenses/categories/${category.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['expense-categories'] }),
  })
  const createSalary = useMutation({
    mutationFn: (values: SalaryForm) => api('/expenses/salary', {
      method: 'POST',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await refresh()
      salaryForm.reset({
        barberId: '', entryType: 'STANDARD', amount: 0, paidDate: today(),
        workDate: today(), method: 'CASH', notes: '',
      })
      setFormMode(null)
    },
  })
  const reverseSalary = useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) =>
      api(`/expenses/salary/${paymentId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: async () => {
      await refresh()
      setReversing(null)
      setReversalReason('')
    },
  })

  const startExpense = () => {
    saveExpense.reset()
    setEditingExpense(null)
    expenseForm.reset({
      title: '',
      categoryId: categories.data?.categories.find((item) => item.is_active && item.name !== 'Salaries')?.id ?? '',
      expenseType: 'OPERATING',
      description: '',
      amount: 0,
      expenseDate: today(),
      paymentMethod: 'CASH',
      barberId: '',
      workDate: '',
      entryType: '',
    })
    setReceiptFile(null)
    setRemoveReceipt(false)
    setFormMode('expense')
  }
  const editExpense = (expense: Expense) => {
    saveExpense.reset()
    setEditingExpense(expense)
    expenseForm.reset({
      title: expense.title,
      categoryId: expense.category_id,
      expenseType: expense.expense_type,
      description: expense.description ?? '',
      amount: Number(expense.amount),
      expenseDate: expense.expense_date.slice(0, 10),
      paymentMethod: expense.payment_method ?? 'CASH',
      barberId: expense.barber_id ?? '',
      workDate: expense.work_date?.slice(0, 10) ?? '',
      entryType: expense.entry_type ?? '',
    })
    setReceiptFile(null)
    setRemoveReceipt(false)
    setFormMode('expense')
  }
  const startSalary = () => {
    createSalary.reset()
    salaryForm.reset({
      barberId: '', entryType: 'STANDARD', amount: 0, paidDate: today(),
      workDate: today(), method: 'CASH', notes: '',
    })
    setFormMode('salary')
  }
  const formatCategory = (category: string) =>
    category.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  const expenseCategoryId = useWatch({ control: expenseForm.control, name: 'categoryId' })
  const expenseEntryType = useWatch({ control: expenseForm.control, name: 'entryType' })
  const expenseCategory = categories.data?.categories.find((item) => item.id === expenseCategoryId)
  const activeCategories = categories.data?.categories.filter((item) => item.is_active) ?? []
  const editingSalary = editingExpense?.expense_type === 'SALARY'

  return (
    <div className="page-stack">
      <header className="page-heading">
        <div>
          <p className="eyebrow">{role === 'OWNER' ? 'Business costs and staff payments' : 'Your pay records'}</p>
          <h1>{role === 'OWNER' ? 'Expenses' : 'My salary'}</h1>
        </div>
        {role === 'OWNER' && (
          <div className="table-actions">
            {section === 'expenses' && <button className="secondary-button" type="button" onClick={() => {
              categories.refetch()
              setCategoriesOpen(true)
            }}>Manage categories</button>}
            {section === 'expenses' && <label className="expense-summary-period">
              <span>Summary</span>
              <select value={summaryPeriod} onChange={(event) => setSummaryPeriod(event.target.value as typeof summaryPeriod)}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="sixMonths">6 months</option>
                <option value="yearly">Yearly</option>
              </select>
            </label>}
            {section === 'expenses' && <button className="primary-button" type="button" onClick={startExpense} disabled={categories.isPending || !activeCategories.some((item) => item.name !== 'Salaries')}>Record expense</button>}
            {section === 'salary' && <button className="primary-button" type="button" onClick={startSalary}>Record salary</button>}
          </div>
        )}
      </header>

      {role === 'OWNER' && (
        <nav className="expenses-tabs" aria-label="Expense sections">
          <button className={section === 'expenses' ? 'active' : ''} type="button" onClick={() => setSection('expenses')}>Business expenses</button>
          <button className={section === 'salary' ? 'active' : ''} type="button" onClick={() => setSection('salary')}>Salary payments</button>
        </nav>
      )}

      <section className="panel">
        <div className="sales-filters expenses-filters">
          <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
          {role === 'OWNER' && section === 'expenses' && <label>Category
            <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              <option value="">All categories</option>
              {categories.data?.categories.map((item) => (
                <option key={item.id} value={item.id}>{item.name}{item.is_active ? '' : ' (inactive)'}</option>
              ))}
            </select>
          </label>}
        </div>
        {role === 'OWNER' && section === 'expenses' ? (
          <div className="expenses-report">
          <p className="expense-report-note">Inventory purchases are reported as expenses; inventory usage is tracked separately in stock movements and is not added as another expense.</p>
          {summary.isPending ? <div className="empty-state">Loading expense summaries…</div>
            : summary.error ? <div className="error-banner inline-error" role="alert">{summary.error.message}</div>
              : summary.data && <div className="expense-summary">
                <div className="expense-summary-total"><span>Total expenses</span><strong>KSh {money(summary.data.total)}</strong></div>
                <ExpenseCategoryChart rows={summary.data.totalsByCategory} />
                <ExpensePeriodTable
                  title={`${summaryPeriod === 'sixMonths' ? '6 months' : summaryPeriod[0].toUpperCase() + summaryPeriod.slice(1)} summary`}
                  rows={summary.data[summaryPeriod === 'daily' ? 'daily'
                    : summaryPeriod === 'weekly' ? 'weekly'
                      : summaryPeriod === 'monthly' ? 'monthly'
                        : summaryPeriod === 'sixMonths' ? 'sixMonths' : 'yearly']}
                  periodType={summaryPeriod === 'daily' ? 'day'
                    : summaryPeriod === 'weekly' ? 'week'
                      : summaryPeriod === 'monthly' ? 'month'
                        : summaryPeriod === 'sixMonths' ? 'sixMonths' : 'year'}
                />
              </div>}
          {expenses.isPending ? <div className="empty-state">Loading expenses…</div>
            : expenses.error ? <div className="error-banner inline-error" role="alert">{expenses.error.message}</div>
              : !expenses.data?.expenses.length ? <div className="empty-state">No expenses match these dates.</div>
                : <div className="table-wrap">
                  <table>
                    <thead><tr><th>Date</th><th>Expense</th><th>Category</th><th>Amount</th></tr></thead>
                    <tbody>{expenses.data.expenses.map((expense) => (
                      <tr
                        key={expense.id}
                        className="expense-selectable-row"
                        tabIndex={0}
                        aria-label={`View details for ${expense.title}`}
                        onClick={() => setSelectedExpense(expense)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            setSelectedExpense(expense)
                          }
                        }}
                      >
                        <td data-label="Date">{dateLabel(expense.expense_date)}</td>
                        <td data-label="Expense">
                          <span className="expense-row-title">
                            <strong>{expense.title}</strong>
                            <span>{expense.expense_type === 'INVENTORY_PURCHASE' ? 'Inventory purchase' : expense.expense_type === 'SALARY' ? 'Salary payment' : 'Operating expense'}</span>
                          </span>
                        </td>
                        <td data-label="Category">{expense.category}</td>
                        <td data-label="Amount">KSh {money(expense.amount)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
          }
          </div>
        ) : salaryPayments.isPending ? <div className="empty-state">Loading salary history…</div>
          : salaryPayments.error ? <div className="error-banner inline-error" role="alert">{salaryPayments.error.message}</div>
            : !salaryPayments.data?.salaryPayments.length ? <div className="empty-state">No salary payments match these dates.</div>
              : <div className="table-wrap">
                <table>
                  <thead><tr>{role === 'OWNER' && <th>Barber</th>}<th>Paid date</th><th>Work date</th><th>Type</th><th>Amount</th><th>Method</th><th>Notes</th>{role === 'OWNER' && <th>Actions</th>}</tr></thead>
                  <tbody>{salaryPayments.data.salaryPayments.map((payment) => (
                    <tr key={payment.id}>
                      {role === 'OWNER' && <td data-label="Barber">{payment.barber_name}</td>}
                      <td data-label="Paid date">{dateLabel(payment.paid_date)}</td>
                      <td data-label="Work date">{dateLabel(payment.work_date)}</td>
                      <td data-label="Type">{formatCategory(payment.entry_type)}</td>
                      <td data-label="Amount" className={payment.amount.startsWith('-') ? 'expense-negative' : ''}>
                        KSh {money(payment.amount)}
                      </td>
                      <td data-label="Method">{payment.method ? formatCategory(payment.method) : '—'}</td>
                      <td data-label="Notes">{payment.notes || '—'}</td>
                      {role === 'OWNER' && <td data-label="Actions">
                        {payment.entry_type !== 'REVERSAL' && !payment.reversal_id
                          ? <button className="text-button text-button-danger" type="button" onClick={() => {
                            reverseSalary.reset()
                            setReversalReason('')
                            setReversing(payment)
                          }}>Reverse</button>
                          : payment.reversal_id ? <span className="salary-reversed-label">Reversed</span> : '—'}
                      </td>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>}
      </section>

      {selectedExpense && (
        <Modal title="Expense details" onClose={() => setSelectedExpense(null)}>
          <div className="sale-detail-card">
            <section className="sale-detail-section">
              <h3>Expense</h3>
              <dl className="sale-detail-grid">
                <div><dt>Title</dt><dd>{selectedExpense.title}</dd></div>
                <div><dt>Category</dt><dd>{selectedExpense.category}</dd></div>
                <div><dt>Type</dt><dd>{selectedExpense.expense_type === 'INVENTORY_PURCHASE' ? 'Inventory purchase' : selectedExpense.expense_type === 'SALARY' ? 'Salary payment' : 'Operating expense'}</dd></div>
                <div><dt>Amount</dt><dd>KSh {money(selectedExpense.amount)}</dd></div>
                <div><dt>Date incurred</dt><dd>{dateLabel(selectedExpense.expense_date)}</dd></div>
                <div><dt>Payment method</dt><dd>{selectedExpense.payment_method ? formatCategory(selectedExpense.payment_method) : 'Not recorded'}</dd></div>
                <div><dt>Recorded by</dt><dd>{selectedExpense.recorded_by}</dd></div>
                <div><dt>Recorded at</dt><dd>{dateTimeLabel(selectedExpense.created_at)}</dd></div>
                <div><dt>Expense ID</dt><dd>{selectedExpense.id}</dd></div>
              </dl>
            </section>
            <section className="sale-detail-section">
              <h3>Description</h3>
              <p className="confirmation-copy">{selectedExpense.description || 'No description provided.'}</p>
            </section>
            {selectedExpense.expense_type === 'SALARY' && (
              <section className="sale-detail-section">
                <h3>Salary details</h3>
                <dl className="sale-detail-grid">
                  <div><dt>Employed barber</dt><dd>{selectedExpense.barber_name ?? '—'}</dd></div>
                  <div><dt>Work date</dt><dd>{selectedExpense.work_date ? dateLabel(selectedExpense.work_date) : '—'}</dd></div>
                  <div><dt>Entry type</dt><dd>{selectedExpense.entry_type ? formatCategory(selectedExpense.entry_type) : '—'}</dd></div>
                  <div><dt>Salary payment ID</dt><dd>{selectedExpense.salary_payment_id ?? '—'}</dd></div>
                  {selectedExpense.entry_type === 'REVERSAL' && <div><dt>Status</dt><dd>Reversal entry</dd></div>}
                  {selectedExpense.reversal_id && <div><dt>Status</dt><dd>Reversed</dd></div>}
                </dl>
              </section>
            )}
            <section className="sale-detail-section">
              <h3>Receipt attachment</h3>
              {selectedExpense.receipt_original_name
                ? <dl className="sale-detail-grid">
                  <div><dt>File</dt><dd><a className="text-button" href={`/api/expenses/${selectedExpense.id}/receipt`}>{selectedExpense.receipt_original_name}</a></dd></div>
                  <div><dt>Format</dt><dd>{selectedExpense.receipt_mime_type ?? '—'}</dd></div>
                  <div><dt>File size</dt><dd>{selectedExpense.receipt_size ? `${(selectedExpense.receipt_size / 1024).toFixed(1)} KB` : '—'}</dd></div>
                </dl>
                : <p className="confirmation-copy">No receipt attached.</p>}
            </section>
            <div className="form-actions">
              {selectedExpense.entry_type !== 'REVERSAL' && !selectedExpense.reversal_id && (
                <button className="primary-button" type="button" onClick={() => {
                  const expense = selectedExpense
                  setSelectedExpense(null)
                  editExpense(expense)
                }}>Edit expense</button>
              )}
              <button className="secondary-button" type="button" onClick={() => setSelectedExpense(null)}>Close</button>
            </div>
          </div>
        </Modal>
      )}

      {formMode === 'expense' && (
        <Modal title={editingExpense ? 'Edit expense' : 'Record business expense'} onClose={() => {
          setFormMode(null)
          setEditingExpense(null)
        }}>
          <form className="form-stack" onSubmit={expenseForm.handleSubmit((values) => saveExpense.mutate({ values, expenseId: editingExpense?.id ?? null }))}>
            <label>Expense title<input {...expenseForm.register('title')} placeholder="e.g. Monthly rent" /></label>
            {expenseForm.formState.errors.title && <small className="field-error">{expenseForm.formState.errors.title.message}</small>}
            <label>Category
              <select {...expenseForm.register('categoryId')}>
                <option value="">Select a category</option>
                {categories.data?.categories
                  .filter((item) => item.is_active || item.id === editingExpense?.category_id)
                  .filter((item) => item.name !== 'Salaries' || editingSalary)
                  .map((item) => <option key={item.id} value={item.id}>{item.name}{item.is_active ? '' : ' (inactive)'}</option>)}
              </select>
            </label>
            {expenseForm.formState.errors.categoryId && <small className="field-error">{expenseForm.formState.errors.categoryId.message}</small>}
            {expenseCategory?.name === 'Salaries' && (
              <>
                <input type="hidden" {...expenseForm.register('entryType')} />
                <label>Employed barber
                  <select {...expenseForm.register('barberId')}>
                    <option value="">Select a barber</option>
                    {barbers.data?.barbers.filter((barber) => barber.status === 'ACTIVE' || barber.id === editingExpense?.barber_id).map((barber) => (
                      <option key={barber.id} value={barber.id}>{barber.full_name}</option>
                    ))}
                  </select>
                </label>
                {expenseForm.formState.errors.barberId && <small className="field-error">{expenseForm.formState.errors.barberId.message}</small>}
                <label>Work date<input {...expenseForm.register('workDate')} type="date" /></label>
                {expenseForm.formState.errors.workDate && <small className="field-error">{expenseForm.formState.errors.workDate.message}</small>}
              </>
            )}
            <label>Expense type
              <select {...expenseForm.register('expenseType')}>
                {editingSalary
                  ? <option value="SALARY">Salary payment</option>
                  : <><option value="OPERATING">Operating expense</option><option value="INVENTORY_PURCHASE">Inventory purchase</option></>}
              </select>
            </label>
            <label>{expenseCategory?.name === 'Salaries' ? 'Description of salary payment' : 'Description'}<textarea {...expenseForm.register('description')} rows={2} placeholder="What was this expense for?" /></label>
            {expenseForm.formState.errors.description && <small className="field-error">{expenseForm.formState.errors.description.message}</small>}
            <label>Amount (KSh)<input {...expenseForm.register('amount', { valueAsNumber: true })} type="number" min={expenseCategory?.name === 'Salaries' && expenseEntryType === 'ADJUSTMENT' ? undefined : '0.01'} step="0.01" /></label>
            {expenseForm.formState.errors.amount && <small className="field-error">{expenseForm.formState.errors.amount.message}</small>}
            <label>Date incurred<input {...expenseForm.register('expenseDate')} type="date" /></label>
            {expenseForm.formState.errors.expenseDate && <small className="field-error">{expenseForm.formState.errors.expenseDate.message}</small>}
            <label>Payment method
              <select {...expenseForm.register('paymentMethod')}>
                <option value="CASH">Cash</option><option value="M_PESA">M-Pesa</option>
              </select>
            </label>
            <label>Receipt attachment (optional)
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={(event) => setReceiptFile(event.target.files?.[0] ?? null)}
              />
            </label>
            {editingExpense?.receipt_original_name && (
              <label className="receipt-remove-option">
                <input type="checkbox" checked={removeReceipt} onChange={(event) => setRemoveReceipt(event.target.checked)} />
                Remove current receipt ({editingExpense.receipt_original_name})
              </label>
            )}
            <small className="form-hint">PDF, JPG, JPEG, or PNG. Maximum size: 5 MB.</small>
            {barbers.error && expenseCategory?.name === 'Salaries' && <div className="error-banner" role="alert">{barbers.error.message}</div>}
            {saveExpense.error && <div className="error-banner" role="alert">{saveExpense.error.message}</div>}
            <div className="form-actions">
              <button className="primary-button" disabled={saveExpense.isPending || categories.isPending}>
                {saveExpense.isPending ? 'Saving…' : editingExpense ? 'Save changes' : 'Save expense'}
              </button>
              <button className="secondary-button" type="button" onClick={() => setFormMode(null)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {categoriesOpen && (
        <Modal title="Manage expense categories" onClose={() => {
          setCategoriesOpen(false)
          setEditingCategory(null)
          setCategoryFormOpen(false)
          saveCategory.reset()
        }}>
          <div className="form-stack">
            <div className="expense-category-heading">
              <p className="login-description">Add categories, arrange their display order, or deactivate unused categories. Existing records keep their category history.</p>
              <button className="primary-button" type="button" onClick={() => {
                saveCategory.reset()
                setEditingCategory(null)
                setCategoryFormOpen(true)
                setCategoryName('')
                setCategorySortOrder(0)
              }}>Add category</button>
            </div>
            {categories.error && <div className="error-banner" role="alert">{categories.error.message}</div>}
            {categories.isPending ? <div className="empty-state">Loading categories…</div>
              : <div className="expense-category-list">
                {categories.data?.categories.map((item) => (
                  <div className={`expense-category-row ${item.is_active ? '' : 'inactive'}`} key={item.id}>
                    <div><strong>{item.name}</strong>
                      <small>Order {item.sort_order} · {item.is_active ? 'Active' : 'Inactive'}
                        {item.name === 'Salaries' ? ' · Required salary category' : ''}
                      </small>
                    </div>
                    <div className="table-actions">
                      {item.name !== 'Salaries' && <button className="text-button" type="button" onClick={() => {
                        saveCategory.reset()
                        setEditingCategory(item)
                        setCategoryFormOpen(true)
                        setCategoryName(item.name)
                        setCategorySortOrder(item.sort_order)
                      }}>Edit</button>}
                      {item.name !== 'Salaries' && <button
                        className={`text-button ${item.is_active ? 'text-button-danger' : 'text-button-success'}`}
                        type="button"
                        disabled={setCategoryActive.isPending}
                        onClick={() => setCategoryActive.mutate({ category: item, isActive: !item.is_active })}
                      >{item.is_active ? 'Deactivate' : 'Activate'}</button>}
                    </div>
                  </div>
                ))}
              </div>}
            {setCategoryActive.error && <div className="error-banner" role="alert">{setCategoryActive.error.message}</div>}
            {categoryFormOpen && (
              <form className="form-stack expense-category-form" onSubmit={(event) => {
                event.preventDefault()
                saveCategory.mutate({
                  name: categoryName.trim(),
                  sortOrder: categorySortOrder,
                })
              }}>
                <h3>{editingCategory ? 'Edit category' : 'New category'}</h3>
                <label>Category name<input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} required maxLength={100} /></label>
                <label>Display order<input type="number" min="0" max="100000" value={categorySortOrder} onChange={(event) => setCategorySortOrder(Number(event.target.value))} /></label>
                {saveCategory.error && <div className="error-banner" role="alert">{saveCategory.error.message}</div>}
                <div className="form-actions">
                  <button className="primary-button" disabled={saveCategory.isPending || !categoryName.trim()}>{saveCategory.isPending ? 'Saving…' : 'Save category'}</button>
                  <button className="secondary-button" type="button" onClick={() => {
                    setEditingCategory(null)
                    setCategoryFormOpen(false)
                    setCategoryName('')
                  }}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        </Modal>
      )}

      {formMode === 'salary' && (
        <Modal title="Record salary payment" onClose={() => setFormMode(null)}>
          <form className="form-stack" onSubmit={salaryForm.handleSubmit((values) => createSalary.mutate(values))}>
            <label>Barber
              <select {...salaryForm.register('barberId')}>
                <option value="">Select a barber</option>
                {barbers.data?.barbers.filter((barber) => barber.status === 'ACTIVE').map((barber) => (
                  <option key={barber.id} value={barber.id}>{barber.full_name}</option>
                ))}
              </select>
            </label>
            {salaryForm.formState.errors.barberId && <small className="field-error">{salaryForm.formState.errors.barberId.message}</small>}
            {barbers.error && <div className="error-banner" role="alert">{barbers.error.message}</div>}
            <label>Payment type
              <select {...salaryForm.register('entryType')}>
                <option value="STANDARD">Standard</option><option value="ADDITIONAL">Additional</option><option value="ADJUSTMENT">Adjustment</option>
              </select>
            </label>
            <label>Amount (KSh)
              <input {...salaryForm.register('amount', { valueAsNumber: true })} type="number" step="0.01" />
            </label>
            {salaryForm.formState.errors.amount && <small className="field-error">{salaryForm.formState.errors.amount.message}</small>}
            <label>Payment date<input {...salaryForm.register('paidDate')} type="date" /></label>
            {salaryForm.formState.errors.paidDate && <small className="field-error">{salaryForm.formState.errors.paidDate.message}</small>}
            <label>Work date<input {...salaryForm.register('workDate')} type="date" /></label>
            {salaryForm.formState.errors.workDate && <small className="field-error">{salaryForm.formState.errors.workDate.message}</small>}
            <label>Payment method
              <select {...salaryForm.register('method')}>
                <option value="CASH">Cash</option><option value="M_PESA">M-Pesa</option>
              </select>
            </label>
            <label>{salaryEntryType === 'ADJUSTMENT' ? 'Adjustment explanation' : 'Salary payment description'}
              <textarea {...salaryForm.register('notes')} rows={3} placeholder="Describe the salary payment" />
            </label>
            {salaryForm.formState.errors.notes && <small className="field-error">{salaryForm.formState.errors.notes.message}</small>}
            {createSalary.error && <div className="error-banner" role="alert">{createSalary.error.message}</div>}
            <div className="form-actions">
              <button className="primary-button" disabled={createSalary.isPending || barbers.isPending}>
                {createSalary.isPending ? 'Saving…' : 'Save payment'}
              </button>
              <button className="secondary-button" type="button" onClick={() => setFormMode(null)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {reversing && (
        <Modal title="Reverse salary payment?" onClose={() => setReversing(null)}>
          <form className="form-stack" onSubmit={(event) => {
            event.preventDefault()
            reverseSalary.mutate({ paymentId: reversing.id, reason: reversalReason.trim() })
          }}>
            <p className="confirmation-copy">
              This creates a permanent reversal of <strong>KSh {money(reversing.amount)}</strong> for {reversing.barber_name}.
              The original record will remain in the history.
            </p>
            <label>Reason<textarea rows={3} value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} required minLength={3} maxLength={2000} /></label>
            {reverseSalary.error && <div className="error-banner" role="alert">{reverseSalary.error.message}</div>}
            <div className="form-actions">
              <button className="danger-button" disabled={reverseSalary.isPending || reversalReason.trim().length < 3}>
                {reverseSalary.isPending ? 'Reversing…' : 'Confirm reversal'}
              </button>
              <button className="secondary-button" type="button" onClick={() => setReversing(null)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
