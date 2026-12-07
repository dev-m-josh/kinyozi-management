import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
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
  phone: z.string().trim().min(9, 'Enter your Kenyan phone number').max(16),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
})
type LoginValues = z.infer<typeof loginSchema>

const ownerProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter at least 2 characters').max(120),
  phone: z.string().trim().min(9, 'Enter your Kenyan phone number').max(16),
})
type OwnerProfileValues = z.infer<typeof ownerProfileSchema>

const ownerPasswordSchema = z.object({
  currentPassword: z.string().max(128),
  newPassword: z.string().refine(
    (value) => value === '' || value.length >= 12,
    'New password must be at least 12 characters',
  ),
  confirmNewPassword: z.string(),
}).refine(
  (values) => Boolean(values.currentPassword) && Boolean(values.newPassword),
  { message: 'Enter your current password and a new password', path: ['currentPassword'] },
).refine(
  (values) => values.confirmNewPassword.length >= 12 && values.newPassword === values.confirmNewPassword,
  { message: 'New passwords must match', path: ['confirmNewPassword'] },
)
type OwnerPasswordValues = z.infer<typeof ownerPasswordSchema>
type OwnerProfileUpdate = Partial<OwnerProfileValues & OwnerPasswordValues>

function LoginPage() {
  const navigate = useNavigate()
  const client = useQueryClient()
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { phone: '', password: '' },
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
        <p className="login-description">Sign in with your registered Kenyan phone number.</p>
        <label>Phone number<input {...form.register('phone')} type="tel" placeholder="0712 345 678" autoComplete="username" /></label>
        {form.formState.errors.phone && <small className="field-error">{form.formState.errors.phone.message}</small>}
        <label>Password<PasswordInput {...form.register('password')} autoComplete="current-password" /></label>
        {form.formState.errors.password && <small className="field-error">{form.formState.errors.password.message}</small>}
        {login.error && <div className="error-banner" role="alert">{login.error.message}</div>}
        <button className="primary-button login-submit" disabled={login.isPending}>{login.isPending ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  )
}

const navigation: Record<UserRole, Array<{ to: string; label: string; icon: IconName }>> = {
  OWNER: [
    { to: '/', label: 'Dashboard', icon: 'dashboard' },
    { to: '/customers', label: 'Customers', icon: 'customers' },
    { to: '/barbers', label: 'Barbers', icon: 'barbers' },
    { to: '/services', label: 'Services & pricing', icon: 'services' },
    { to: '/pos', label: 'Point of sale', icon: 'pos' },
    { to: '/sales', label: 'Sales', icon: 'sales' },
    { to: '/expenses', label: 'Expenses', icon: 'expenses' },
    { to: '/reports', label: 'Reports & analytics', icon: 'reports' },
  ],
  BARBER: [
    { to: '/', label: 'Dashboard', icon: 'dashboard' },
    { to: '/customers', label: 'Customers', icon: 'customers' },
    { to: '/services', label: 'Services', icon: 'services' },
    { to: '/pos', label: 'Point of sale', icon: 'pos' },
    { to: '/sales', label: 'My sales', icon: 'sales' },
    { to: '/expenses', label: 'My salary', icon: 'expenses' },
    { to: '/reports', label: 'My reports', icon: 'reports' },
  ],
}

function Dashboard({ user }: { user: User }) {
  return (
    <section className="welcome-panel">
      <p className="eyebrow">{user.role === 'OWNER' ? 'Business workspace' : 'Barber workspace'}</p>
      <h1>Hello, {user.fullName}</h1>
      <p>{user.role === 'OWNER'
        ? 'Manage your customers, employed barbers, and service menu.'
        : 'Record your services and sales, and view customers relevant to your work.'}</p>
      <div className="dashboard-shortcuts">
        {navigation[user.role].filter((item) => item.to !== '/').map((item) => (
          <NavLink key={item.to} to={item.to} className="shortcut-card">
            <strong><Icon name={item.icon} />{item.label}</strong><span>Open <Icon name="arrow" /></span>
          </NavLink>
        ))}
      </div>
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
        phone: data.user.phone,
      })
      passwordForm.reset({
        currentPassword: '',
        newPassword: '',
        confirmNewPassword: '',
      })
      setProfileMode('view')
    },
  })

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
        phone: user.phone,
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
        {logout.error && <div className="navbar-error error-banner" role="alert">{logout.error.message}</div>}
        <div className={user ? 'workspace-layout' : 'public-layout'}>
          {user && <aside className="workspace-sidebar">
            <p className="workspace-sidebar-label">Workspace</p>
            <nav aria-label="Workspace navigation">
              {navigation[user.role].map((item) => (
                <NavLink key={item.to} to={item.to} end={item.to === '/'}>
                  <Icon name={item.icon} />{item.label}
                </NavLink>
              ))}
            </nav>
          </aside>}
          <main className="main-area">
            <div className="page-content">
              <Routes>
                <Route path="/services" element={<ServicesPage role={user?.role ?? null} />} />
                {!user && <Route path="/login" element={<LoginPage />} />}
                {user && <>
                  <Route path="/" element={<Dashboard user={user} />} />
                  <Route path="/customers" element={<CustomersPage role={user.role} />} />
                  <Route path="/pos" element={<PosPage user={user} />} />
                  <Route path="/sales" element={<SalesPage role={user.role} />} />
                  <Route path="/expenses" element={<ExpensesPage role={user.role} />} />
                  <Route path="/reports" element={<ReportsPage role={user.role} />} />
                  <Route path="/sales/:id/receipt" element={<ReceiptPage role={user.role} />} />
                  {user.role === 'OWNER' && <Route path="/barbers" element={<BarbersPage />} />}
                </>}
                <Route path="*" element={<Navigate to={user ? '/' : '/services'} replace />} />
              </Routes>
            </div>
          </main>
        </div>
        {profileOpen && user && (
          <Modal title="Your profile" onClose={() => setProfileOpen(false)}>
            {profileMode === 'edit-profile' && user.role === 'OWNER' ? (
              <form className="form-stack" onSubmit={profileForm.handleSubmit((values) => updateOwnerProfile.mutate(values))}>
                <label>Full name<input {...profileForm.register('fullName')} autoComplete="name" /></label>
                {profileForm.formState.errors.fullName && <small className="field-error">{profileForm.formState.errors.fullName.message}</small>}
                <label>Phone number<input {...profileForm.register('phone')} type="tel" placeholder="0712 345 678" autoComplete="tel" /></label>
                {profileForm.formState.errors.phone && <small className="field-error">{profileForm.formState.errors.phone.message}</small>}
                {updateOwnerProfile.error && <div className="error-banner" role="alert">{updateOwnerProfile.error.message}</div>}
                <div className="form-actions">
                  <button className="primary-button" disabled={updateOwnerProfile.isPending}>
                    {updateOwnerProfile.isPending ? 'Saving…' : 'Save profile'}
                  </button>
                  <button className="secondary-button" type="button" onClick={() => setProfileMode('view')}>Cancel</button>
                </div>
              </form>
            ) : profileMode === 'change-password' && user.role === 'OWNER' ? (
              <form className="form-stack" onSubmit={passwordForm.handleSubmit((values) => updateOwnerProfile.mutate(values))}>
                <p className="login-description">Confirm your current password, then enter and confirm your new password.</p>
                <label>Current password<PasswordInput {...passwordForm.register('currentPassword')} autoComplete="current-password" /></label>
                {passwordForm.formState.errors.currentPassword && <small className="field-error">{passwordForm.formState.errors.currentPassword.message}</small>}
                <label>New password<PasswordInput {...passwordForm.register('newPassword')} autoComplete="new-password" /></label>
                {passwordForm.formState.errors.newPassword && <small className="field-error">{passwordForm.formState.errors.newPassword.message}</small>}
                <label>Confirm new password<PasswordInput {...passwordForm.register('confirmNewPassword')} autoComplete="new-password" /></label>
                {passwordForm.formState.errors.confirmNewPassword && <small className="field-error">{passwordForm.formState.errors.confirmNewPassword.message}</small>}
                {updateOwnerProfile.error && <div className="error-banner" role="alert">{updateOwnerProfile.error.message}</div>}
                <div className="form-actions">
                  <button className="primary-button" disabled={updateOwnerProfile.isPending}>
                    {updateOwnerProfile.isPending ? 'Updating…' : 'Change password'}
                  </button>
                  <button className="secondary-button" type="button" onClick={() => setProfileMode('view')}>Cancel</button>
                </div>
              </form>
            ) : (
              <div className="profile-details">
                <div className="profile-avatar">{user.fullName.slice(0, 1).toUpperCase()}</div>
                <h3>{user.fullName}</h3>
                <p>{user.role === 'OWNER' ? 'Business owner' : 'Employed barber'}</p>
                <dl className="sale-detail-grid">
                  <div><dt>Phone</dt><dd>{user.phone}</dd></div>
                  <div><dt>Role</dt><dd>{user.role === 'OWNER' ? 'Owner' : 'Barber'}</dd></div>
                </dl>
                <div className="form-actions">
                  {user.role === 'OWNER' && <>
                    <button className="primary-button" type="button" onClick={() => {
                    profileForm.reset({
                      fullName: user.fullName,
                      phone: user.phone,
                    })
                    updateOwnerProfile.reset()
                    setProfileMode('edit-profile')
                  }}>Edit profile</button>
                    <button className="secondary-button" type="button" onClick={() => {
                      passwordForm.reset({ currentPassword: '', newPassword: '', confirmNewPassword: '' })
                      updateOwnerProfile.reset()
                      setProfileMode('change-password')
                    }}>Change password</button>
                  </>}
                  <button className="secondary-button" type="button" onClick={() => setProfileOpen(false)}>Close</button>
                </div>
              </div>
            )}
          </Modal>
        )}
      </div>
    </BrowserRouter>
  )
}

function App() {
  return <QueryClientProvider client={queryClient}><AppRoutes /></QueryClientProvider>
}

export default App
