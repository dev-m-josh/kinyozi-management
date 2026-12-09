import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { api, type Barber, type Customer, type Service, type User } from '../lib/api'

type SaleLine = { serviceId: string; quantity: number; performer: string }

export function PosPage({ user }: { user: User }) {
  const [customerType, setCustomerType] = useState<'registered' | 'walk-in'>('registered')
  const [customerId, setCustomerId] = useState('')
  const [walkInName, setWalkInName] = useState('')
  const [walkInPhone, setWalkInPhone] = useState('')
  const [items, setItems] = useState<SaleLine[]>([{ serviceId: '', quantity: 1, performer: 'OWNER' }])
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'M_PESA'>('CASH')
  const [mpesaCode, setMpesaCode] = useState('')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const customers = useQuery({
      queryKey: ["customers", "pos", user.role, ""],
      queryFn: () => api<{ customers: Customer[] }>("/customers/pos"),
  });
  const services = useQuery({
    queryKey: ['services', user.role],
    queryFn: () => api<{ services: Service[] }>('/services'),
  })
  const barbers = useQuery({
    queryKey: ['barbers'],
    queryFn: () => api<{ barbers: Barber[] }>('/barbers'),
    enabled: user.role === 'OWNER',
  })
  const createSale = useMutation({
    mutationFn: () => api<{ sale: { id: string } }>('/sales', {
      method: 'POST',
      body: JSON.stringify({
        customer: customerType === 'registered'
          ? { type: 'registered', customerId }
          : { type: 'walk-in', name: walkInName, phone: walkInPhone },
        items: items.map((item) => ({
          serviceId: item.serviceId,
          quantity: Number(item.quantity),
          ...(user.role === 'OWNER'
            ? { performedBy: item.performer === 'OWNER' ? 'OWNER' : { barberProfileId: item.performer } }
            : {}),
        })),
        payment: {
          method: paymentMethod,
          ...(paymentMethod === 'M_PESA' ? { mpesaCode } : {}),
        },
      }),
    }),
    onSuccess: async (data) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['customer-history'] }),
      ])
      navigate(`/sales/${data.sale.id}/receipt`)
    },
  })

  const activeServices = services.data?.services.filter((service) => service.status === 'ACTIVE') ?? []
  const activeBarbers = barbers.data?.barbers.filter((barber) => barber.status === 'ACTIVE') ?? []
  const total = items.reduce((sum, item) => {
    const price = activeServices.find((service) => service.id === item.serviceId)?.price
    return sum + (price ? Number(price) * Number(item.quantity || 0) : 0)
  }, 0)
  const dataPending = customers.isPending || services.isPending || (user.role === 'OWNER' && barbers.isPending)
  const dataError = customers.error ?? services.error ?? barbers.error

  const updateLine = (index: number, patch: Partial<SaleLine>) => {
    setItems((current) => current.map((item, lineIndex) =>
      lineIndex === index ? { ...item, ...patch } : item,
    ))
  }
  const addLine = () => setItems((current) => [...current, {
    serviceId: '',
    quantity: 1,
    performer: 'OWNER',
  }])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    createSale.reset()
    createSale.mutate()
  }

  return (
    <div className="page-stack">
      <header className="page-heading">
        <div><p className="eyebrow">Record a completed transaction</p><h1>Point of sale</h1></div>
      </header>
      {dataPending ? <section className="panel empty-state">Loading customers and services…</section>
        : dataError ? <div className="error-banner" role="alert">{dataError.message}</div>
          : <form className="pos-layout" onSubmit={submit}>
            <section className="panel pos-panel">
              <div className="pos-section">
                <h2>Customer</h2>
                <div className="payment-choice">
                  <label><input type="radio" name="customer-type" checked={customerType === 'registered'}
                    onChange={() => setCustomerType('registered')} /> Registered customer</label>
                  <label><input type="radio" name="customer-type" checked={customerType === 'walk-in'}
                    onChange={() => setCustomerType('walk-in')} /> Walk-in customer</label>
                </div>
                {customerType === 'registered' ? (
                  <label className="form-stack">Select customer
                    <select required value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                      <option value="">Choose a customer</option>
                      {customers.data?.customers.map((customer) => (
                        <option key={customer.id} value={customer.id}>{customer.full_name} {customer.phone}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <p className="pos-summary-note">Walk-in details are saved with this sale only and will not create a customer profile.</p>
                    <div className="pos-walk-in-fields">
                      <label>Name <span className="optional">(optional)</span>
                        <input value={walkInName} maxLength={120} onChange={(event) => setWalkInName(event.target.value)}
                          placeholder="Walk-in customer" />
                      </label>
                      <label>Phone <span className="optional">(optional)</span>
                        <input type="tel" value={walkInPhone} onChange={(event) => setWalkInPhone(event.target.value)}
                          placeholder="0712 345 678" />
                      </label>
                    </div>
                  </>
                )}
              </div>
              <div className="pos-section">
                <div className="pos-section-heading"><h2>Services</h2><button type="button" className="secondary-button" onClick={addLine}>Add service</button></div>
                {!activeServices.length && <div className="empty-state">No active services are available.</div>}
                <div className="pos-lines">
                  {items.map((item, index) => {
                    const selectedService = activeServices.find((service) => service.id === item.serviceId)
                    return (
                        <div className="pos-line" key={index}>
                            <label>
                                Service
                                <select
                                    required
                                    value={item.serviceId}
                                    onChange={(event) => updateLine(index, { serviceId: event.target.value })}
                                >
                                    <option value="">Choose service</option>
                                    {activeServices
                                        .filter(
                                            (service) =>
                                                !items.some(
                                                    (otherItem, otherIndex) =>
                                                        otherIndex !== index && otherItem.serviceId === service.id,
                                                ),
                                        )
                                        .map((service) => (
                                            <option key={service.id} value={service.id}>
                                                {service.name} · KSh {Number(service.price).toLocaleString()}
                                            </option>
                                        ))}
                                </select>
                            </label>
                            <label>
                                Qty
                                <input
                                    type="number"
                                    min="1"
                                    max="100"
                                    step="1"
                                    required
                                    value={item.quantity}
                                    onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })}
                                />
                            </label>
                            {user.role === "OWNER" && (
                                <label>
                                    Performed by
                                    <select
                                        value={item.performer}
                                        onChange={(event) => updateLine(index, { performer: event.target.value })}
                                    >
                                        <option value="OWNER">{user.fullName} (owner)</option>
                                        {activeBarbers.map((barber) => (
                                            <option key={barber.id} value={barber.id}>
                                                {barber.full_name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            )}
                            <strong className="pos-line-total">
                                KSh{" "}
                                {(
                                    (selectedService ? Number(selectedService.price) : 0) * item.quantity
                                ).toLocaleString()}
                            </strong>
                            {items.length > 1 && (
                                <button
                                    type="button"
                                    className="text-button"
                                    onClick={() =>
                                        setItems((current) => current.filter((_, lineIndex) => lineIndex !== index))
                                    }
                                >
                                    Remove
                                </button>
                            )}
                        </div>
                    );
                  })}
                </div>
              </div>
              <div className="pos-section">
                <h2>Payment</h2>
                <div className="payment-choice">
                  <label><input type="radio" name="payment-method" checked={paymentMethod === 'CASH'} onChange={() => setPaymentMethod('CASH')} /> Cash</label>
                  <label><input type="radio" name="payment-method" checked={paymentMethod === 'M_PESA'} onChange={() => setPaymentMethod('M_PESA')} /> M-Pesa</label>
                </div>
                {paymentMethod === 'M_PESA' && (
                  <label className="form-stack">M-Pesa transaction code
                    <input required minLength={5} maxLength={20} autoComplete="off" value={mpesaCode}
                      onChange={(event) => setMpesaCode(event.target.value.toUpperCase())} placeholder="e.g. QWE123ABC" />
                    <small className="optional">This payment will remain pending until the owner verifies it.</small>
                  </label>
                )}
              </div>
              {createSale.error && <div className="error-banner" role="alert">{createSale.error.message}</div>}
            </section>
            <aside className="panel pos-summary">
              <p className="eyebrow">Transaction summary</p>
              <div className="pos-summary-total"><span>Total</span><strong>KSh {total.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
              <p className="pos-summary-note">Prices are taken from the active service menu. Cash is recorded as received; M-Pesa is pending owner verification.</p>
              <button className="primary-button" disabled={createSale.isPending || !activeServices.length}>
                {createSale.isPending ? 'Recording sale…' : 'Complete sale'}
              </button>
            </aside>
          </form>}
    </div>
  )
}
