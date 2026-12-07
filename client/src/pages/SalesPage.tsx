import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Modal } from '../components/Modal'
import { api, type Barber, type Customer, type Sale, type UserRole } from '../lib/api'

export function SalesPage({ role }: { role: UserRole }) {
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [barberProfileId, setBarberProfileId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('')
  const queryClient = useQueryClient()
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  if (barberProfileId) params.set('barberProfileId', barberProfileId)
  if (customerId) params.set('customerId', customerId)
  if (paymentMethod) params.set('paymentMethod', paymentMethod)
  if (paymentStatus) params.set('paymentStatus', paymentStatus)

  const sales = useQuery({
    queryKey: ['sales', role, params.toString()],
    queryFn: () => api<{ sales: Sale[] }>(`/sales${params.size ? `?${params}` : ''}`),
  })
  const barbers = useQuery({
    queryKey: ['barbers'],
    queryFn: () => api<{ barbers: Barber[] }>('/barbers'),
    enabled: role === 'OWNER',
  })
  const customers = useQuery({
    queryKey: ['customers', role, ''],
    queryFn: () => api<{ customers: Customer[] }>('/customers'),
    enabled: role === 'OWNER',
  })
  const verifyPayment = useMutation({
    mutationFn: (saleId: string) => api(`/sales/${saleId}/payment/verify`, { method: 'PATCH' }),
    onSuccess: async (_data, saleId) => {
      await queryClient.invalidateQueries({ queryKey: ['sales'] })
      setSelectedSale((current) => current?.id === saleId
        ? { ...current, payment_status: 'VERIFIED' }
        : current)
    },
  })

  const formatDate = (value: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value))

  return (
    <div className="page-stack">
      <header className="page-heading">
        <div><p className="eyebrow">Transactions and payment status</p><h1>Sales</h1></div>
        <Link className="primary-button link-button" to="/pos">New sale</Link>
      </header>
      <section className="panel">
        {role === 'OWNER' && (
          <div className="sales-filters">
            <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
            <label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
            <label>Barber
              <select value={barberProfileId} onChange={(event) => setBarberProfileId(event.target.value)}>
                <option value="">All staff</option>
                {barbers.data?.barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.full_name}</option>)}
              </select>
            </label>
            <label>Customer
              <select value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                <option value="">All customers</option>
                {customers.data?.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.full_name}</option>)}
              </select>
            </label>
            <label>Method
              <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                <option value="">All methods</option><option value="CASH">Cash</option><option value="M_PESA">M-Pesa</option>
              </select>
            </label>
            <label>Payment status
              <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>
                <option value="">All statuses</option><option value="PENDING">Pending</option>
                <option value="RECEIVED">Received</option><option value="VERIFIED">Verified</option>
              </select>
            </label>
          </div>
        )}
        {verifyPayment.error && <div className="error-banner sales-error" role="alert">{verifyPayment.error.message}</div>}
        {sales.isPending ? <div className="empty-state">Loading sales…</div>
          : sales.error ? <div className="error-banner sales-error" role="alert">{sales.error.message}</div>
            : !sales.data?.sales.length ? <div className="empty-state">No sales match these filters.</div>
              : <div className="table-wrap">
                <table className="sales-table">
                  <thead><tr><th>Sale</th><th>Date</th><th>Customer</th><th>{role === 'OWNER' ? 'Total' : 'Your subtotal'}</th><th>Details</th></tr></thead>
                  <tbody>{sales.data.sales.map((sale) => (
                    <tr key={sale.id}>
                      <td data-label="Sale"><strong>{sale.sale_number}</strong></td>
                      <td data-label="Date">{formatDate(sale.sold_at)}</td>
                      <td data-label="Customer">
                        <span>{sale.customer_name}</span>
                        {sale.customer_phone && <small className="sale-customer-phone">{sale.customer_phone}</small>}
                      </td>
                      <td data-label={role === 'OWNER' ? 'Sale total' : 'Your service subtotal'}>
                        KSh {Number(sale.total).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td data-label="Details">
                        <button className="text-button" type="button" onClick={() => setSelectedSale(sale)}>
                          View sale
                        </button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>}
      </section>
      {selectedSale && (
        <Modal title={`Sale ${selectedSale.sale_number}`} onClose={() => setSelectedSale(null)}>
          <div className="sale-detail-card">
            <section className="sale-detail-section">
              <h3>Sale information</h3>
              <dl className="sale-detail-grid">
                <div><dt>Status</dt><dd><span className="status-pill received">Completed</span></dd></div>
                <div><dt>Date and time</dt><dd>{formatDate(selectedSale.sold_at)}</dd></div>
                <div><dt>Customer</dt><dd>{selectedSale.customer_name}</dd></div>
                {selectedSale.customer_phone && <div><dt>Phone</dt><dd>{selectedSale.customer_phone}</dd></div>}
                {role === 'OWNER' && selectedSale.recorded_by_name &&
                  <div><dt>Recorded by</dt><dd>{selectedSale.recorded_by_name}</dd></div>}
              </dl>
            </section>
            <section className="sale-detail-section">
              <h3>Services</h3>
              <div className="sale-detail-items">
                {selectedSale.items.map((item) => (
                  <div className="sale-detail-item" key={item.id}>
                    <div><strong>{item.service_name_at_sale}</strong>
                      <small>{role === 'OWNER' ? `Performed by ${item.performed_by}` : 'Performed by you'} · Qty {item.quantity}</small>
                    </div>
                    <span>KSh {Number(item.line_total).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                ))}
              </div>
              <div className="sale-detail-total">
                <span>{role === 'OWNER' ? 'Sale total' : 'Your service subtotal'}</span>
                <strong>KSh {Number(selectedSale.total).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
            </section>
            {role === 'OWNER' && (
              <section className="sale-detail-section">
                <h3>Payment</h3>
                <dl className="sale-detail-grid">
                  <div><dt>Method</dt><dd>{selectedSale.payment_method === 'M_PESA' ? 'M-Pesa' : selectedSale.payment_method ?? 'Not recorded'}</dd></div>
                  <div><dt>Payment status</dt><dd>
                    <span className={`status-pill ${(selectedSale.payment_status ?? 'pending').toLowerCase()}`}>
                      {selectedSale.payment_status ?? 'Unpaid'}
                    </span>
                  </dd></div>
                  {selectedSale.payment_amount &&
                    <div><dt>Amount paid</dt><dd>KSh {Number(selectedSale.payment_amount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>}
                  {selectedSale.mpesa_code && <div><dt>M-Pesa code</dt><dd>{selectedSale.mpesa_code}</dd></div>}
                </dl>
                {selectedSale.payment_status === 'PENDING' && (
                  <button className="secondary-button" type="button" disabled={verifyPayment.isPending}
                    onClick={() => verifyPayment.mutate(selectedSale.id)}>
                    {verifyPayment.isPending ? 'Verifying…' : 'Verify M-Pesa payment'}
                  </button>
                )}
              </section>
            )}
            {verifyPayment.error && <div className="error-banner" role="alert">{verifyPayment.error.message}</div>}
            <div className="form-actions">
              <Link className="primary-button link-button" to={`/sales/${selectedSale.id}/receipt`}>
                {role === 'OWNER' ? 'Open receipt' : 'Open service summary'}
              </Link>
              <button type="button" className="secondary-button" onClick={() => setSelectedSale(null)}>Close</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
