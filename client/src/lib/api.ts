export type UserRole = 'OWNER' | 'BARBER'
export type User = {
  id: string
  fullName: string
  phone: string | null
  email: string | null
  emailVerified: boolean
  role: UserRole
  barberProfileId: string | null
}

export type Customer = {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Barber = {
    id: string;
    user_id: string;
    full_name: string;
    phone: string | null;
    email: string | null;
    email_verified: boolean;
    password_setup_required: boolean;
    status: "ACTIVE" | "INACTIVE";
    joined_at: string;
    notes: string | null;
};

export type Service = {
  id: string
  name: string
  description: string | null
  price: string
  status: 'ACTIVE' | 'INACTIVE'
  created_at: string
  updated_at: string
}

export type SaleItem = {
  id: string
  service_name_at_sale: string
  unit_price: string
  quantity: number
  line_total: string
  performed_by: string
}

export type Sale = {
  id: string
  sale_number: string
  status: 'COMPLETED'
  customer_id: string | null
  customer_name: string
  customer_phone: string | null
  recorded_by_name: string | null
  sold_at: string
  total: string
  payment_method: 'CASH' | 'M_PESA' | null
  payment_status: 'PENDING' | 'RECEIVED' | 'VERIFIED' | 'FAILED' | 'REFUNDED' | null
  payment_amount: string | null
  mpesa_code: string | null
  items: SaleItem[]
}

export type Expense = {
  id: string
  title: string
  description: string | null
  amount: string
  expense_date: string
  expense_type: 'OPERATING' | 'INVENTORY_PURCHASE' | 'SALARY'
  payment_method: 'CASH' | 'M_PESA' | null
  created_at: string
  recorded_by: string
  category_id: string
  category: string
  receipt_original_name: string | null
  receipt_mime_type: string | null
  receipt_size: number | null
  barber_id: string | null
  barber_name: string | null
  work_date: string | null
  entry_type: 'STANDARD' | 'ADDITIONAL' | 'ADJUSTMENT' | 'REVERSAL' | null
  salary_payment_id: string | null
  reversal_id: string | null
}

export type ExpenseCategory = {
  id: string
  name: string
  sort_order: number
  is_active: boolean
}

export type ExpenseSummary = {
  totalsByCategory: Array<{
    category_id: string
    category: string
    amount: string
    expense_count: number
  }>
  daily: Array<{ period: string; amount: string; expense_count: number }>
  weekly: Array<{ period: string; amount: string; expense_count: number }>
  monthly: Array<{ period: string; amount: string; expense_count: number }>
  sixMonths: Array<{ period: string; amount: string; expense_count: number }>
  yearly: Array<{ period: string; amount: string; expense_count: number }>
  total: string
}

export type SalaryPayment = {
  id: string
  barber_id: string
  amount: string
  entry_type: 'STANDARD' | 'ADDITIONAL' | 'ADJUSTMENT' | 'REVERSAL'
  paid_at: string
  paid_date: string
  work_date: string
  method: 'CASH' | 'M_PESA' | null
  notes: string | null
  reverses_payment_id: string | null
  expense_id: string
  barber_name: string
  recorded_by: string
  reversal_id: string | null
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    credentials: 'include',
  })

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Request failed' }))
    throw new Error(typeof body.error === 'string' ? body.error : 'Request failed')
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
