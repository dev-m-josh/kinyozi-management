import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { api, type UserRole } from '../lib/api'

type Receipt = {
  saleNumber: string
  soldAt: string
  business: { name: string; phone: string | null; email: string | null; address: string | null; footer: string | null }
  customer: { name: string; phone: string | null }
  items: Array<{
    service_name: string
    unit_price: string
    quantity: number
    line_total: string
    performed_by: string
  }>
  total: string
  isPersonalSummary: boolean
  payment: null | {
    method: 'CASH' | 'M_PESA'
    amount: string
    status: string
    mpesaCode: string | null
    paidAt: string
  }
}

export function ReceiptPage({ role }: { role: UserRole }) {
  const { id } = useParams()
  const receiptQuery = useQuery({
    queryKey: ['receipt', id, role],
    queryFn: () => api<{ receipt: Receipt }>(`/sales/${id}/receipt`),
    enabled: Boolean(id),
  })
  const formatDate = (value: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value))

  if (receiptQuery.isPending) return <div className="empty-state">Loading receipt…</div>
  if (receiptQuery.error) return <div className="page-stack">
    <div className="error-banner" role="alert">{receiptQuery.error.message}</div><Link to="/sales">Back to sales</Link>
  </div>

  const receipt = receiptQuery.data.receipt
  return (
    <div className="receipt-page">
      <div className="receipt-actions">
        <Link className="secondary-button link-button" to="/sales">Back to sales</Link>
        <button className="primary-button" onClick={() => window.print()}>Print receipt</button>
      </div>
      <article className="receipt-card">
        <header className="receipt-header">
          <div className="brand-monogram">KP</div>
          <p className="eyebrow">{receipt.business.name}</p>
          <h1>{receipt.isPersonalSummary ? 'Service summary' : 'Payment receipt'}</h1>
          <p>{receipt.isPersonalSummary
            ? 'Personal services recorded for this transaction'
            : 'Thank you for choosing KinyoziPro'}</p>
          {(receipt.business.phone || receipt.business.email || receipt.business.address) && (
            <p>{[receipt.business.phone, receipt.business.email, receipt.business.address].filter(Boolean).join(' · ')}</p>
          )}
        </header>
        <dl className="receipt-metadata">
          <div><dt>Receipt</dt><dd>{receipt.saleNumber}</dd></div>
          <div><dt>Date</dt><dd>{formatDate(receipt.soldAt)}</dd></div>
          <div><dt>Customer</dt><dd>{receipt.customer.name}</dd></div>
          {receipt.customer.phone && <div><dt>Phone</dt><dd>{receipt.customer.phone}</dd></div>}
        </dl>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Service</th><th>Barber</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
            <tbody>{receipt.items.map((item, index) => (
              <tr key={`${item.service_name}-${index}`}>
                <td>{item.service_name}</td><td>{item.performed_by}</td><td>{item.quantity}</td>
                <td>KSh {Number(item.unit_price).toFixed(2)}</td><td>KSh {Number(item.line_total).toFixed(2)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="receipt-total"><span>{receipt.isPersonalSummary ? 'Personal subtotal' : 'Total'}</span>
          <strong>KSh {Number(receipt.total).toFixed(2)}</strong>
        </div>
        {receipt.payment && (
          <dl className="receipt-metadata receipt-payment">
            <div><dt>Payment method</dt><dd>{receipt.payment.method === 'M_PESA' ? 'M-Pesa' : 'Cash'}</dd></div>
            <div><dt>Payment status</dt><dd>{receipt.payment.status}</dd></div>
            {receipt.payment.mpesaCode && <div><dt>M-Pesa code</dt><dd>{receipt.payment.mpesaCode}</dd></div>}
          </dl>
        )}
        <footer className="receipt-footer">{receipt.business.footer || `${receipt.business.name} · KES`}</footer>
      </article>
    </div>
  )
}
