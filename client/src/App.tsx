import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { BarbersPage } from './pages/BarbersPage'
import { CustomersPage } from './pages/CustomersPage'
import { ServicesPage } from './pages/ServicesPage'
import { PosPage } from './pages/PosPage'
import { SalesPage } from './pages/SalesPage'
import { ReceiptPage } from './pages/ReceiptPage'
import { ExpensesPage } from './pages/ExpensesPage'
import { ReportsPage } from './pages/ReportsPage'
import { api, type User, type UserRole } from './lib/api'
import { Modal } from './components/Modal'
import { Icon, type IconName } from './components/Icon'
import { PasswordInput } from './components/PasswordInput'
import './App.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
})

const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter your email address or phone number').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
})
type LoginValues = z.infer<typeof loginSchema>

const activationSchema = z
    .object({
        password: z.string().min(8, "Password must be at least 8 characters").max(128),
        confirmPassword: z.string().min(8, "Confirm your password").max(128),
    })
    .refine((values) => values.password === values.confirmPassword, {
        message: "Passwords must match",
        path: ["confirmPassword"],
    });

type ActivationValues = z.infer<typeof activationSchema>;

const ownerProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter at least 2 characters').max(120),
  phone: z.string().trim().max(16).or(z.literal('')).optional(),
  email: z.string().trim().email('Enter a valid email address').max(254).or(z.literal('')).optional(),
})
type OwnerProfileValues = z.infer<typeof ownerProfileSchema>

const ownerPasswordSchema = z.object({
  currentPassword: z.string().max(128),
  newPassword: z.string().refine(
    (value) => value === '' || value.length >= 8,
    'New password must be at least 8 characters',
  ),
  confirmNewPassword: z.string(),
}).refine(
  (values) => Boolean(values.currentPassword) && Boolean(values.newPassword),
  { message: 'Enter your current password and a new password', path: ['currentPassword'] },
).refine(
  (values) => values.confirmNewPassword.length >= 8 && values.newPassword === values.confirmNewPassword,
  { message: 'New passwords must match', path: ['confirmNewPassword'] },
)
type OwnerPasswordValues = z.infer<typeof ownerPasswordSchema>
type OwnerProfileUpdate = Partial<OwnerProfileValues & OwnerPasswordValues>

function LoginPage() {
  const navigate = useNavigate()
  const client = useQueryClient()
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
  })
  const login = useMutation({
    mutationFn: (values: LoginValues) => api<{ user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(values),
    }),
    onSuccess: (data) => {
      client.setQueryData(['current-user'], data)
      navigate('/', { replace: true })
    },
  })

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={form.handleSubmit((values) => login.mutate(values))}>
        <div className="login-brand-mark">KP</div>
        <p className="eyebrow">KinyoziPro team access</p>
        <h1>Welcome back</h1>
        <p className="login-description">Sign in with your registered email address or Kenyan phone number.</p>
        <label>Email address or phone number<input {...form.register('identifier')} placeholder="you@example.com or 0712 345 678" autoComplete="username" /></label>
        {form.formState.errors.identifier && <small className="field-error">{form.formState.errors.identifier.message}</small>}
        <label>Password<PasswordInput {...form.register('password')} autoComplete="current-password" /></label>
        {form.formState.errors.password && <small className="field-error">{form.formState.errors.password.message}</small>}
        {login.error && <div className="error-banner" role="alert">{login.error.message}</div>}
        <div className="login-links"><Link to="/forgot-password">Forgot password?</Link><Link to="/register">Create account</Link></div>
        <button className="primary-button login-submit" disabled={login.isPending}>{login.isPending ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  )
}

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter at least 2 characters').max(120),
  phone: z.string().trim().max(16).or(z.literal('')).optional(),
  email: z.string().trim().email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  confirmPassword: z.string().min(8, 'Confirm your password').max(128),
}).refine((value) => value.password === value.confirmPassword, {
  message: 'Passwords must match', path: ['confirmPassword'],
})
type RegisterValues = z.infer<typeof registerSchema>

function RegisterPage() {
  const form = useForm<RegisterValues>({ resolver: zodResolver(registerSchema), defaultValues: { fullName: '', phone: '', email: '', password: '', confirmPassword: '' } })
  const register = useMutation({
    mutationFn: (values: RegisterValues) => api<{ message: string; verificationEmailSent: boolean }>('/auth/register', { method: 'POST', body: JSON.stringify(values) }),
  })
  if (register.isSuccess) return <main className="login-page"><section className="login-card auth-status-card">
    <div className="login-brand-mark">KP</div><p className="eyebrow">Account created</p><h1>Check your email</h1>
    <p className="login-description">{register.data.verificationEmailSent
      ? 'A verification link was sent. The link expires in 24 hours.'
      : 'Your account was created, but the verification email could not be submitted. You can request it again.'}</p>
    <div className="login-links"><Link to="/verify-email">Request another email</Link><Link to="/login">Back to login</Link></div>
  </section></main>
  return <main className="login-page"><form className="login-card" onSubmit={form.handleSubmit((values) => register.mutate(values))}>
    <div className="login-brand-mark">KP</div><p className="eyebrow">New KinyoziPro account</p><h1>Create account</h1>
    <label>Full name<input {...form.register('fullName')} autoComplete="name" /></label>{form.formState.errors.fullName && <small className="field-error">{form.formState.errors.fullName.message}</small>}
    <label>Phone number<input {...form.register('phone')} type="tel" placeholder="0712 345 678" autoComplete="tel" /></label>{form.formState.errors.phone && <small className="field-error">{form.formState.errors.phone.message}</small>}
    <label>Email address<input {...form.register('email')} type="email" placeholder="you@example.com" autoComplete="email" /></label>{form.formState.errors.email && <small className="field-error">{form.formState.errors.email.message}</small>}
    <label>Password<PasswordInput {...form.register('password')} autoComplete="new-password" /></label>{form.formState.errors.password && <small className="field-error">{form.formState.errors.password.message}</small>}
    <label>Confirm password<PasswordInput {...form.register('confirmPassword')} autoComplete="new-password" /></label>{form.formState.errors.confirmPassword && <small className="field-error">{form.formState.errors.confirmPassword.message}</small>}
    {register.error && <div className="error-banner" role="alert">{register.error.message}</div>}
    <button className="primary-button login-submit" disabled={register.isPending}>{register.isPending ? 'Creating account…' : 'Create account'}</button>
    <div className="login-links"><Link to="/login">Already have an account?</Link></div>
  </form></main>
}

function ForgotPasswordPage() {
  const form = useForm<{ email: string }>({ defaultValues: { email: '' } })
  const forgot = useMutation({ mutationFn: (values: { email: string }) => api<{ message: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify(values) }) })
  if (forgot.isSuccess) return <main className="login-page"><section className="login-card auth-status-card"><div className="login-brand-mark">KP</div><p className="eyebrow">Password recovery</p><h1>Check your email</h1><p className="login-description">If a verified account exists for this email, a password reset link has been sent.</p><div className="login-links"><Link to="/login">Back to login</Link></div></section></main>
  return <main className="login-page"><form className="login-card" onSubmit={form.handleSubmit((values) => forgot.mutate(values))}>
    <div className="login-brand-mark">KP</div><p className="eyebrow">Password recovery</p><h1>Forgot password</h1>
    <p className="login-description">Enter the verified email address used by your KinyoziPro account.</p>
    <label>Email address<input {...form.register('email', { required: 'Enter your email address' })} type="email" autoComplete="email" /></label>
    {form.formState.errors.email && <small className="field-error">{form.formState.errors.email.message}</small>}
    {forgot.error && <div className="error-banner" role="alert">{forgot.error.message}</div>}
    <button className="primary-button login-submit" disabled={forgot.isPending}>{forgot.isPending ? 'Sending…' : 'Send reset link'}</button>
    <div className="login-links"><Link to="/login">Back to login</Link></div>
  </form></main>
}

function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [resendEmail, setResendEmail] = useState('')
  const resend = useMutation({
    mutationFn: (email: string) => api<{ message: string }>('/auth/verification/resend', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  })
  const verify = useQuery({
    queryKey: ['verify-email', token],
    queryFn: () => api<{ message: string }>(`/auth/verify-email?token=${encodeURIComponent(token)}`),
    enabled: Boolean(token),
    retry: false,
  })
  const verified = Boolean(token) && !verify.isPending && !verify.error && verify.isSuccess
  return <main className="login-page"><section className="login-card auth-status-card">
    <div className="login-brand-mark">KP</div><p className="eyebrow">Email verification</p>
    <h1>{verified ? 'Email verified' : verify.isPending ? 'Verifying…' : 'Verification link unavailable'}</h1>
    <p className="login-description">{verified
      ? 'Your email address has been verified successfully.'
      : !token
        ? 'Enter your email address to request a new verification link.'
        : verify.error
          ? 'This link is invalid, expired, or has already been used.'
          : 'The verification link could not be checked.'}</p>
    {(!verified || !token) && <form className="auth-resend-form" onSubmit={(event) => {
      event.preventDefault()
      if (resendEmail.trim()) resend.mutate(resendEmail.trim())
    }}>
      <label>Email address<input type="email" value={resendEmail} onChange={(event) => setResendEmail(event.target.value)} autoComplete="email" required /></label>
      {resend.isSuccess && <div className="success-banner" role="status">If this account is eligible, a verification email will be sent.</div>}
      {resend.error && <div className="error-banner" role="alert">{resend.error.message}</div>}
      <button className="secondary-button login-submit" type="submit" disabled={resend.isPending}>{resend.isPending ? 'Sending…' : 'Send new verification email'}</button>
    </form>}
    <div className="login-links"><Link to="/login">Continue to login</Link></div>
  </section></main>
}

function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const form = useForm<{ password: string; confirmPassword: string }>({ defaultValues: { password: '', confirmPassword: '' } })
  const reset = useMutation({ mutationFn: (values: { password: string; confirmPassword: string }) => api<{ message: string }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, ...values }) }) })
  if (reset.isSuccess) return <main className="login-page"><section className="login-card auth-status-card"><div className="login-brand-mark">KP</div><p className="eyebrow">Password recovery</p><h1>Password updated</h1><p className="login-description">Your password has changed. Sign in again on all devices.</p><div className="login-links"><Link to="/login">Sign in</Link></div></section></main>
  return <main className="login-page"><form className="login-card" onSubmit={form.handleSubmit((values) => {
    if (!token) return
    if (values.password !== values.confirmPassword) { form.setError('confirmPassword', { message: 'Passwords must match' }); return }
    reset.mutate(values)
  })}>
    <div className="login-brand-mark">KP</div><p className="eyebrow">Password recovery</p><h1>Reset password</h1>
    {!token && <div className="error-banner" role="alert">This password reset link is missing or invalid.</div>}
    <label>New password<PasswordInput {...form.register('password', { required: 'Enter a new password', minLength: { value: 8, message: 'Use at least 8 characters' } })} autoComplete="new-password" /></label>{form.formState.errors.password && <small className="field-error">{form.formState.errors.password.message}</small>}
    <label>Confirm password<PasswordInput {...form.register('confirmPassword', { required: 'Confirm your new password' })} autoComplete="new-password" /></label>{form.formState.errors.confirmPassword && <small className="field-error">{form.formState.errors.confirmPassword.message}</small>}
    {reset.error && <div className="error-banner" role="alert">{reset.error.message}</div>}
    <button className="primary-button login-submit" disabled={!token || reset.isPending}>{reset.isPending ? 'Updating…' : 'Reset password'}</button>
  </form></main>
}


function ActivateAccountPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";

  const form = useForm<ActivationValues>({
    resolver: zodResolver(activationSchema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  const activate = useMutation({
    mutationFn: (values: ActivationValues) =>
      api<{ message: string; }>("/auth/activate-account", {
        method: "POST",
        body: JSON.stringify({
          token,
          ...values,
        }),
      }),
  });

  if (activate.isSuccess) {
    return (
      <main className="login-page">
        <section className="login-card auth-status-card">
          <div className="login-brand-mark">KP</div>
          <p className="eyebrow">Account activation</p>
          <h1>Account activated!</h1>
          <p className="login-description">
            Your KinyoziPro barber account is ready. You can now sign in using your email address or phone
            number and your new password.
          </p>
          <div className="login-links">
            <Link to="/login">Sign in to KinyoziPro</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={form.handleSubmit((values) => activate.mutate(values))}>
        <div className="login-brand-mark">KP</div>
        <p className="eyebrow">Welcome to KinyoziPro</p>
        <h1>Activate your account</h1>

        <p className="login-description">Create your personal password to activate your barber account.</p>

        {!token && (
          <div className="error-banner" role="alert">
            This activation link is missing its token. Please contact your business owner for a new
            invitation.
          </div>
        )}

        <label>
          New password
          <PasswordInput {...form.register("password")} autoComplete="new-password" />
        </label>
        {form.formState.errors.password && (
          <small className="field-error">{form.formState.errors.password.message}</small>
        )}

        <label>
          Confirm password
          <PasswordInput {...form.register("confirmPassword")} autoComplete="new-password" />
        </label>
        {form.formState.errors.confirmPassword && (
          <small className="field-error">{form.formState.errors.confirmPassword.message}</small>
        )}

        {activate.error && (
          <div className="error-banner" role="alert">
            {activate.error.message}
          </div>
        )}

        <button className="primary-button login-submit" type="submit" disabled={!token || activate.isPending}>
          {activate.isPending ? "Activating account…" : "Activate account"}
        </button>

        <div className="login-links">
          <Link to="/login">Back to login</Link>
        </div>
      </form>
    </main>
  );
}

const navigation: Record<UserRole, Array<{ to: string; label: string; icon: IconName }>> = {
    OWNER: [
        { to: "/", label: "Dashboard", icon: "dashboard" },
        { to: "/customers", label: "Customers", icon: "customers" },
        { to: "/barbers", label: "Barbers", icon: "barbers" },
        { to: "/services", label: "Services & pricing", icon: "services" },
        { to: "/pos", label: "Point of sale", icon: "pos" },
        { to: "/sales", label: "Sales", icon: "sales" },
        { to: "/expenses", label: "Expenses", icon: "expenses" },
        { to: "/reports", label: "Reports & analytics", icon: "reports" },
    ],
    BARBER: [
        { to: "/", label: "Dashboard", icon: "dashboard" },
        { to: "/services", label: "Services", icon: "services" },
        { to: "/pos", label: "Point of sale", icon: "pos" },
        { to: "/sales", label: "My sales", icon: "sales" },
        { to: "/expenses", label: "My salary", icon: "expenses" },
        { to: "/reports", label: "My reports", icon: "reports" },
    ],
};

function Dashboard({ user }: { user: User }) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  const today = `${part('year')}-${part('month')}-${part('day')}`
  const report = useQuery({
    queryKey: ['dashboard-reports', user.role, today],
    queryFn: () => api<{
      sales: { metrics: Record<string, string | number>; history: { rows: Array<Record<string, string | number | null>> } }
      financial?: Record<string, string | number>
      payments?: { cash_total: string; mpesa_total: string; cash_count: number; mpesa_count: number }
      expenses?: { metrics: Record<string, string | number> }
      barbers?: Array<{ barber_name: string; revenue: string }>
      inventory?: { low_stock_count: number }
      salary: { total: string; paymentCount: number }
    }>(`/reports?from=${today}&to=${today}&pageSize=5`),
  })
  const money = (value: string | number | null | undefined) =>
    `KSh ${Number(value ?? 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const data = report.data

  return (
    <section className="dashboard-page">
      <header className="dashboard-heading">
        <div><p className="eyebrow">{user.role === 'OWNER' ? 'Business workspace' : 'Barber workspace'}</p><h1>Hello, {user.fullName}</h1></div>
        <span>Today · Nairobi</span>
      </header>
      {report.isPending ? <div className="panel empty-state">Loading today's overview…</div>
        : report.error ? <div className="error-banner" role="alert">{report.error.message}</div>
          : data && (user.role === 'OWNER' ? <>
            <div className="dashboard-metrics">
              <article><span>Today's sales</span><strong>{money(data.sales.metrics.gross_sales)}</strong></article>
              <article><span>Today's expenses</span><strong>{money(data.expenses?.metrics.total_expenses)}</strong></article>
              <article><span>Operating result</span><strong>{money(data.financial?.netOperatingResult)}</strong><small>Net sales less total expenses</small></article>
              <article><span>Cash / M-Pesa</span><strong>{money(data.payments?.cash_total)} / {money(data.payments?.mpesa_total)}</strong><small>{data.payments?.cash_count ?? 0} cash · {data.payments?.mpesa_count ?? 0} M-Pesa</small></article>
            </div>
            <div className="dashboard-section-grid">
              <section className="dashboard-panel">
                <div className="dashboard-panel-heading"><h2>Sales by barber</h2><Link to="/reports">View report</Link></div>
                {(data.barbers ?? []).length ? <div className="dashboard-barber-list">
                  {(data.barbers ?? []).slice(0, 5).map((barber) => <div key={barber.barber_name}><span>{barber.barber_name}</span><strong>{money(barber.revenue)}</strong></div>)}
                </div> : <div className="empty-state">No completed barber sales today.</div>}
              </section>
              <section className="dashboard-panel">
                <div className="dashboard-panel-heading"><h2>Alerts</h2><Link to="/reports">Inventory</Link></div>
                <div className="dashboard-alert"><span>Low-stock items</span><strong>{data.inventory?.low_stock_count ?? 0}</strong></div>
              </section>
            </div>
            <section className="dashboard-panel">
              <div className="dashboard-panel-heading"><h2>Recent transactions</h2><Link to="/sales">View sales</Link></div>
              {data.sales.history.rows.length ? <div className="dashboard-recent-list">
                {data.sales.history.rows.slice(0, 5).map((row, index) => <div key={String(row.id ?? row.sale_number ?? index)}>
                  <div><strong>{String(row.sale_number ?? 'Sale')}</strong><span>{String(row.customer_name ?? 'Walk-in')}</span></div><strong>{money(row.amount)}</strong>
                </div>)}
              </div> : <div className="empty-state">No transactions today.</div>}
            </section>
          </> : <>
            <div className="dashboard-metrics">
              <article><span>Today's personal sales</span><strong>{money(data.sales.metrics.personal_service_revenue)}</strong></article>
              <article><span>Completed services</span><strong>{String(data.sales.metrics.sale_count ?? 0)}</strong></article>
              <article><span>Customers served</span><strong>{String(data.sales.metrics.customers_served ?? 0)}</strong></article>
              <article><span>Salary payments</span><strong>{money(data.salary.total)}</strong><small>{data.salary.paymentCount} payment records</small></article>
            </div>
            <section className="dashboard-panel">
              <div className="dashboard-panel-heading"><h2>Recent personal sales</h2><Link to="/sales">View history</Link></div>
              {data.sales.history.rows.length ? <div className="dashboard-recent-list">
                {data.sales.history.rows.slice(0, 5).map((row, index) => <div key={String(row.id ?? row.sale_number ?? index)}>
                  <div><strong>{String(row.service_name ?? 'Service')}</strong><span>{String(row.sale_number ?? 'Sale')}</span></div><strong>{money(row.amount)}</strong>
                </div>)}
              </div> : <div className="empty-state">No personal sales today.</div>}
            </section>
            <div className="dashboard-quick-actions"><Link to="/pos" className="primary-button">Record sale</Link><Link to="/reports" className="secondary-button">View reports</Link></div>
          </>)}
    </section>
  )
}

function AppNavbar({ user, onProfile, onLogout, loggingOut }: {
  user: User | undefined
  onProfile: () => void
  onLogout: () => void
  loggingOut: boolean
}) {
  return (
    <header className="site-navbar">
      <div className="site-navbar-inner">
        <Link to={user ? '/' : '/services'} className="site-brand" aria-label="KinyoziPro home">
          <span className="brand-monogram">KP</span>
          <span>Kinyozi<strong>Pro</strong></span>
        </Link>
        <nav className={`site-navigation ${user ? '' : 'site-navigation-public'}`} aria-label="Main navigation">
          <NavLink to="/services"><Icon name="services" />Services</NavLink>
        </nav>
        <div className="site-account-actions">
          {user && <button className="profile-button" type="button" onClick={onProfile}>
            <span className="avatar">{user.fullName.slice(0, 1).toUpperCase()}</span>
            <span>Profile</span>
          </button>}
          {user
            ? <button className="primary-button navbar-auth-button" type="button" onClick={onLogout} disabled={loggingOut}>
              <Icon name="logout" />{loggingOut ? 'Logging out…' : 'Log out'}
            </button>
            : <Link className="primary-button navbar-auth-button" to="/login"><Icon name="login" />Log in</Link>}
        </div>
      </div>
    </header>
  )
}

function AppRoutes() {
  const [profileOpen, setProfileOpen] = useState(false)
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [profileMode, setProfileMode] = useState<'view' | 'edit-profile' | 'change-password'>('view')
  const client = useQueryClient()
  const profileForm = useForm<OwnerProfileValues>({
    resolver: zodResolver(ownerProfileSchema),
    defaultValues: { fullName: '', phone: '' },
  })
  const passwordForm = useForm<OwnerPasswordValues>({
    resolver: zodResolver(ownerPasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmNewPassword: '' },
  })
  const currentUser = useQuery({
    queryKey: ['current-user'],
    queryFn: () => api<{ user: User }>('/auth/me'),
  })
  const logout = useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSuccess: async () => {
      await client.cancelQueries()
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'current-user' })
      client.setQueryData(['current-user'], null)
      setProfileOpen(false)
    },
  })
  const updateOwnerProfile = useMutation({
    mutationFn: (values: OwnerProfileUpdate) => api<{ user: User }>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(values),
    }),
    onSuccess: (data) => {
      client.setQueryData(['current-user'], data)
      profileForm.reset({
        fullName: data.user.fullName,
        phone: data.user.phone ?? '',
        email: data.user.email ?? '',
      })
      passwordForm.reset({
        currentPassword: '',
        newPassword: '',
        confirmNewPassword: '',
      })
      setProfileMode('view')
    },
  })


  const resendVerification = useMutation({
      mutationFn: (email: string) =>
          api<{ message: string }>("/auth/verification/resend", {
              method: "POST",
              body: JSON.stringify({ email }),
          }),
  });


  if (currentUser.isPending) return <div className="app-loading">Loading KinyoziPro…</div>
  if (currentUser.error && currentUser.error.message !== 'Authentication required' &&
      currentUser.error.message !== 'Session expired or invalid') {
    return <main className="app-loading"><div className="error-banner">{currentUser.error.message}</div></main>
  }
  const user = currentUser.data?.user
  const openProfile = () => {
    if (user?.role === 'OWNER') {
      profileForm.reset({
        fullName: user.fullName,
        phone: user.phone ?? '',
        email: user.email ?? '',
      })
      passwordForm.reset({ currentPassword: '', newPassword: '', confirmNewPassword: '' })
      updateOwnerProfile.reset()
      setProfileMode('view')
    }
    setProfileOpen(true)
  }

  return (
      <BrowserRouter>
          <div className="app-shell">
              <AppNavbar
                  user={user}
                  onProfile={openProfile}
                  onLogout={() => logout.mutate()}
                  loggingOut={logout.isPending}
              />
              {logout.error && (
                  <div className="navbar-error error-banner" role="alert">
                      {logout.error.message}
                  </div>
              )}
              <div className={user ? "workspace-layout" : "public-layout"}>
                  {user && (
                      <aside className="workspace-sidebar">
                          <p className="workspace-sidebar-label">Workspace</p>
                          <nav aria-label="Workspace navigation">
                              {navigation[user.role].map((item) => (
                                  <NavLink key={item.to} to={item.to} end={item.to === "/"}>
                                      <Icon name={item.icon} />
                                      {item.label}
                                  </NavLink>
                              ))}
                          </nav>
                      </aside>
                  )}
                  <main className="main-area">
                      <div className="page-content">
                          <Routes>
                              <Route path="/services" element={<ServicesPage role={user?.role ?? null} />} />
                              {!user && <Route path="/login" element={<LoginPage />} />}
                              {!user && <Route path="/register" element={<RegisterPage />} />}
                              {!user && <Route path="/forgot-password" element={<ForgotPasswordPage />} />}
                              {!user && <Route path="/reset-password" element={<ResetPasswordPage />} />}
                              <Route path="/verify-email" element={<VerifyEmailPage />} />
                              <Route path="/activate-account" element={<ActivateAccountPage />} />
                              {user && (
                                  <>
                                      <Route path="/" element={<Dashboard user={user} />} />
                                      <Route path="/customers" element={<CustomersPage role={user.role} />} />
                                      <Route path="/pos" element={<PosPage user={user} />} />
                                      <Route path="/sales" element={<SalesPage role={user.role} />} />
                                      <Route path="/expenses" element={<ExpensesPage role={user.role} />} />
                                      <Route path="/reports" element={<ReportsPage role={user.role} />} />
                                      <Route path="/sales/:id/receipt" element={<ReceiptPage role={user.role} />} />
                                      {user.role === "OWNER" && <Route path="/barbers" element={<BarbersPage />} />}
                                  </>
                              )}
                              <Route path="*" element={<Navigate to={user ? "/" : "/services"} replace />} />
                          </Routes>
                      </div>
                  </main>
              </div>
              {user && (
                  <nav className="mobile-bottom-nav" aria-label="Primary mobile navigation">
                      {user.role === "OWNER" ? (
                          <>
                              <NavLink to="/" end>
                                  <Icon name="dashboard" />
                                  <span>Home</span>
                              </NavLink>
                              <NavLink to="/sales">
                                  <Icon name="sales" />
                                  <span>Sales</span>
                              </NavLink>
                              <NavLink to="/customers">
                                  <Icon name="customers" />
                                  <span>Customers</span>
                              </NavLink>
                              <NavLink to="/reports">
                                  <Icon name="reports" />
                                  <span>Reports</span>
                              </NavLink>
                          </>
                      ) : (
                          <>
                              <NavLink to="/" end>
                                  <Icon name="dashboard" />
                                  <span>Home</span>
                              </NavLink>
                              <NavLink to="/sales">
                                  <Icon name="sales" />
                                  <span>Sales</span>
                              </NavLink>
                              <NavLink to="/pos">
                                  <Icon name="pos" />
                                  <span>Queue</span>
                              </NavLink>
                              <NavLink to="/sales">
                                  <Icon name="arrow" />
                                  <span>History</span>
                              </NavLink>
                          </>
                      )}
                      <button type="button" className="mobile-more-button" onClick={() => setMobileMoreOpen(true)}>
                          <Icon name="profile" />
                          <span>More</span>
                      </button>
                  </nav>
              )}
              {mobileMoreOpen && user && (
                  <Modal title="More" onClose={() => setMobileMoreOpen(false)}>
                      <div className="mobile-more-links">
                          {user.role === "OWNER" && (
                              <>
                                  <Link to="/barbers" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="barbers" />
                                      Barbers
                                  </Link>
                                  <Link to="/services" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="services" />
                                      Services
                                  </Link>
                                  <Link to="/expenses" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="expenses" />
                                      Expenses
                                  </Link>
                              </>
                          )}
                          {user.role === "BARBER" && (
                              <>
                                  <Link to="/services" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="services" />
                                      Services
                                  </Link>
                                  <Link to="/expenses" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="expenses" />
                                      My salary
                                  </Link>
                                  <Link to="/reports" onClick={() => setMobileMoreOpen(false)}>
                                      <Icon name="reports" />
                                      My reports
                                  </Link>
                              </>
                          )}
                          <button
                              type="button"
                              onClick={() => {
                                  setMobileMoreOpen(false);
                                  openProfile();
                              }}
                          >
                              <Icon name="profile" />
                              Profile
                          </button>
                          <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending}>
                              <Icon name="logout" />
                              Log out
                          </button>
                      </div>
                  </Modal>
              )}
              {profileOpen && user && (
                  <Modal title="Your profile" onClose={() => setProfileOpen(false)}>
                      {profileMode === "edit-profile" && user.role === "OWNER" ? (
                          <form
                              className="form-stack"
                              onSubmit={profileForm.handleSubmit((values) => updateOwnerProfile.mutate(values))}
                          >
                              <label>
                                  Full name
                                  <input {...profileForm.register("fullName")} autoComplete="name" />
                              </label>
                              {profileForm.formState.errors.fullName && (
                                  <small className="field-error">{profileForm.formState.errors.fullName.message}</small>
                              )}
                              <label>
                                  Phone number
                                  <input
                                      {...profileForm.register("phone")}
                                      type="tel"
                                      placeholder="0712 345 678"
                                      autoComplete="tel"
                                  />
                              </label>
                              <label>
                                  Email address
                                  <input
                                      {...profileForm.register("email")}
                                      type="email"
                                      placeholder="owner@example.com"
                                      autoComplete="email"
                                  />
                              </label>
                              {profileForm.formState.errors.phone && (
                                  <small className="field-error">{profileForm.formState.errors.phone.message}</small>
                              )}
                              {updateOwnerProfile.error && (
                                  <div className="error-banner" role="alert">
                                      {updateOwnerProfile.error.message}
                                  </div>
                              )}
                              <div className="form-actions">
                                  <button className="primary-button" disabled={updateOwnerProfile.isPending}>
                                      {updateOwnerProfile.isPending ? "Saving…" : "Save profile"}
                                  </button>
                                  <button
                                      className="secondary-button"
                                      type="button"
                                      onClick={() => setProfileMode("view")}
                                  >
                                      Cancel
                                  </button>
                              </div>
                          </form>
                      ) : profileMode === "change-password" && user.role === "OWNER" ? (
                          <form
                              className="form-stack"
                              onSubmit={passwordForm.handleSubmit((values) => updateOwnerProfile.mutate(values))}
                          >
                              <p className="login-description">
                                  Confirm your current password, then enter and confirm your new password.
                              </p>
                              <label>
                                  Current password
                                  <PasswordInput
                                      {...passwordForm.register("currentPassword")}
                                      autoComplete="current-password"
                                  />
                              </label>
                              {passwordForm.formState.errors.currentPassword && (
                                  <small className="field-error">
                                      {passwordForm.formState.errors.currentPassword.message}
                                  </small>
                              )}
                              <label>
                                  New password
                                  <PasswordInput
                                      {...passwordForm.register("newPassword")}
                                      autoComplete="new-password"
                                  />
                              </label>
                              {passwordForm.formState.errors.newPassword && (
                                  <small className="field-error">
                                      {passwordForm.formState.errors.newPassword.message}
                                  </small>
                              )}
                              <label>
                                  Confirm new password
                                  <PasswordInput
                                      {...passwordForm.register("confirmNewPassword")}
                                      autoComplete="new-password"
                                  />
                              </label>
                              {passwordForm.formState.errors.confirmNewPassword && (
                                  <small className="field-error">
                                      {passwordForm.formState.errors.confirmNewPassword.message}
                                  </small>
                              )}
                              {updateOwnerProfile.error && (
                                  <div className="error-banner" role="alert">
                                      {updateOwnerProfile.error.message}
                                  </div>
                              )}
                              <div className="form-actions">
                                  <button className="primary-button" disabled={updateOwnerProfile.isPending}>
                                      {updateOwnerProfile.isPending ? "Updating…" : "Change password"}
                                  </button>
                                  <button
                                      className="secondary-button"
                                      type="button"
                                      onClick={() => setProfileMode("view")}
                                  >
                                      Cancel
                                  </button>
                              </div>
                          </form>
                      ) : (
                          <div className="profile-details">
                              <div className="profile-hero">
                                  <div className="profile-avatar">{user.fullName.slice(0, 1).toUpperCase()}</div>

                                  <h3>{user.fullName}</h3>

                                  <span className="profile-role">
                                      {user.role === "OWNER" ? "Business Owner" : "Employed Barber"}
                                  </span>
                              </div>

                              <section className="profile-info-section">
                                  <h4>Contact information</h4>

                                  <div className="profile-info-card">
                                      <div className="profile-info-item">
                                          <span className="profile-info-icon">☎</span>
                                          <div>
                                              <small>Phone number</small>
                                              <strong>{user.phone || "Not provided"}</strong>
                                          </div>
                                      </div>

                                      <div className="profile-info-item">
                                          <span className="profile-info-icon">✉</span>
                                          <div>
                                              <small>Email address</small>
                                              <strong>{user.email || "Not provided"}</strong>
                                          </div>
                                      </div>
                                  </div>
                              </section>

                              <section className="profile-info-section">
                                  <h4>Account security</h4>

                                  <div className="profile-verification-card">
                                      <div>
                                          <strong>Email verification</strong>
                                          <small>
                                              {user.emailVerified
                                                  ? "Your email address is verified."
                                                  : "Your email address needs verification."}
                                          </small>
                                      </div>

                                      <span
                                          className={`profile-status ${user.emailVerified ? "verified" : "unverified"}`}
                                      >
                                          {user.emailVerified ? "Verified" : "Not verified"}
                                      </span>
                                  </div>

                                  {!user.emailVerified && user.email && (
                                      <div className="profile-verification-action">
                                          <button
                                              className="primary-button"
                                              type="button"
                                              onClick={() => resendVerification.mutate(user.email!)}
                                              disabled={resendVerification.isPending}
                                          >
                                              {resendVerification.isPending
                                                  ? "Sending verification email…"
                                                  : "Verify email"}
                                          </button>
                                      </div>
                                  )}

                                  {!user.email && (
                                      <p className="login-description">
                                          No email address is registered. Please contact the business owner to update
                                          your account.
                                      </p>
                                  )}

                                  {resendVerification.isSuccess && (
                                      <div className="success-banner" role="status">
                                          If your account is eligible, a verification email will be sent. Check your
                                          inbox.
                                      </div>
                                  )}

                                  {resendVerification.error && (
                                      <div className="error-banner" role="alert">
                                          {resendVerification.error.message}
                                      </div>
                                  )}
                              </section>

                              <section className="profile-info-section">
                                  <h4>Account type</h4>
                                  <div className="profile-info-card">
                                      <div className="profile-info-item">
                                          <span className="profile-info-icon">♙</span>
                                          <div>
                                              <small>Role</small>
                                              <strong>{user.role === "OWNER" ? "Owner" : "Barber"}</strong>
                                          </div>
                                      </div>
                                  </div>
                              </section>

                              <div className="profile-actions">
                                  {user.role === "OWNER" && (
                                      <>
                                          <button
                                              className="primary-button"
                                              type="button"
                                              onClick={() => {
                                                  profileForm.reset({
                                                      fullName: user.fullName,
                                                      phone: user.phone ?? "",
                                                      email: user.email ?? "",
                                                  });
                                                  updateOwnerProfile.reset();
                                                  setProfileMode("edit-profile");
                                              }}
                                          >
                                              Edit profile
                                          </button>

                                          <button
                                              className="secondary-button"
                                              type="button"
                                              onClick={() => {
                                                  passwordForm.reset({
                                                      currentPassword: "",
                                                      newPassword: "",
                                                      confirmNewPassword: "",
                                                  });
                                                  updateOwnerProfile.reset();
                                                  setProfileMode("change-password");
                                              }}
                                          >
                                              Change password
                                          </button>
                                      </>
                                  )}

                                  <button
                                      className="secondary-button"
                                      type="button"
                                      onClick={() => setProfileOpen(false)}
                                  >
                                      Close
                                  </button>
                              </div>
                          </div>
                      )}
                  </Modal>
              )}
          </div>
      </BrowserRouter>
  );
}

function App() {
  return <QueryClientProvider client={queryClient}><AppRoutes /></QueryClientProvider>
}

export default App
