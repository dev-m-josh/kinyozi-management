import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Modal } from '../components/Modal'
import { api, type Customer, type UserRole } from '../lib/api'

const customerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter at least 2 characters").max(120),
    phone: z
      .string()
      .trim()
      .max(16)
      .refine((value) => value === "" || value.length >= 9, "Enter a valid Kenyan phone number"),
    email: z.union([z.string().trim().email("Enter a valid email address").max(254), z.literal("")]),
    notes: z.string().trim().max(2000),
  });
type CustomerForm = z.infer<typeof customerSchema>

type CustomerHistory = {
  sale_id: string
  sale_item_id: string
  sale_number: string
  sold_at: string
  status: string
  service_name: string
  unit_price: string
  quantity: number
  line_total: string
  performed_by: string
}

function CustomerFields({
    register,
    errors,
}: {
    register: ReturnType<typeof useForm<CustomerForm>>["register"];
    errors: ReturnType<typeof useForm<CustomerForm>>["formState"]["errors"];
}) {
    const fullNameRegistration = register("fullName");

    return (
        <>
            <label>
                Full name
                <input
                    {...fullNameRegistration}
                    autoComplete="name"
                    onChange={(event) => {
                        const input = event.currentTarget;
                        const formatted = input.value
                            .toLowerCase()
                            .replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toUpperCase())
                            .replace(/\.+\s*$/, "");
                        input.value = formatted;
                        fullNameRegistration.onChange(event);
                    }}
                />
            </label>
            {errors.fullName && <small className="field-error">{errors.fullName.message}</small>}
            <label>
                Phone <span className="optional">(optional)</span>
                <input {...register("phone")} type="tel" placeholder="0712 345 678" autoComplete="tel" />
            </label>{" "}
            {errors.phone && <small className="field-error">{errors.phone.message}</small>}
            <label>
                Email <span className="optional">(optional)</span>
                <input {...register("email")} type="email" autoComplete="email" />
            </label>
            {errors.email && <small className="field-error">{errors.email.message}</small>}
            <label>
                Notes <span className="optional">(optional)</span>
                <textarea {...register("notes")} rows={3} />
            </label>
            {errors.notes && <small className="field-error">{errors.notes.message}</small>}
        </>
    );
}

export function CustomersPage({ role }: { role: UserRole }) {
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'create' | Customer | null>(null)
  const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null)
  const queryClient = useQueryClient()
  const customersQuery = useQuery({
    queryKey: ['customers', role, search],
    queryFn: () => api<{ customers: Customer[] }>(`/customers?search=${encodeURIComponent(search)}`),
  })
  const customerForm = useForm<CustomerForm>({
    resolver: zodResolver(customerSchema),
    defaultValues: { fullName: '', phone: '', email: '', notes: '' },
  })
  const historyQuery = useQuery({
    queryKey: ['customer-history', historyCustomer?.id, role],
    queryFn: () => api<{ history: CustomerHistory[] }>(`/customers/${historyCustomer!.id}/history`),
    enabled: Boolean(historyCustomer),
  })
  const createCustomer = useMutation({
    mutationFn: (values: CustomerForm) => api('/customers', {
      method: 'POST',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['customers'] })
      setModal(null)
      customerForm.reset()
    },
  })
  const updateCustomer = useMutation({
    mutationFn: ({ id, values }: { id: string; values: CustomerForm }) => api(`/customers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['customers'] })
      setModal(null)
      customerForm.reset()
    },
  })
  const activeError = createCustomer.error ?? updateCustomer.error

  const openEdit = (customer: Customer) => {
    customerForm.reset({
        fullName: customer.full_name,
        phone: customer.phone ?? "",
        email: customer.email ?? "",
        notes: customer.notes ?? "",
    });
    setModal(customer)
  }

  const openCreate = () => {
    customerForm.reset({ fullName: '', phone: '', email: '', notes: '' })
    createCustomer.reset()
    updateCustomer.reset()
    setModal('create')
  }

  const submitCustomer = customerForm.handleSubmit((values) => {
    if (modal === 'create') createCustomer.mutate(values)
    if (modal && modal !== 'create') updateCustomer.mutate({ id: modal.id, values })
  })

  const rows = customersQuery.data?.customers ?? []
  const formatDate = (date: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(date))

  return (
      <div className="page-stack">
          <header className="page-heading">
              <div>
                  <p className="eyebrow">Customer directory</p>
                  <h1>Customers</h1>
              </div>
              {role === "OWNER" && (
                  <button className="primary-button" onClick={openCreate}>
                      Add customer
                  </button>
              )}
          </header>
          <section className="panel">
              <div className="table-toolbar">
                  <label className="search-field">
                      Search customers
                      <input
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                          placeholder="Name or phone number"
                      />
                  </label>
              </div>
              {customersQuery.isPending ? (
                  <div className="empty-state">Loading customers…</div>
              ) : customersQuery.error ? (
                  <div className="error-banner" role="alert">
                      {customersQuery.error.message}
                  </div>
              ) : rows.length === 0 ? (
                  <div className="empty-state">No customers found.</div>
              ) : (
                  <div className="table-wrap">
                      <table className="customers-table">
                          <thead>
                              <tr>
                                  <th>Name</th>
                                  <th>Phone</th>
                                  <th>Email</th>
                                  <th>Registered</th>
                                  <th>Actions</th>
                              </tr>
                          </thead>
                          <tbody>
                              {rows.map((customer) => (
                                  <tr key={customer.id}>
                                      <td data-label="Name">{customer.full_name}</td>
                                      <td data-label="Phone">{customer.phone || "—"}</td>
                                      <td data-label="Email">{customer.email || "—"}</td>
                                      <td data-label="Registered">{formatDate(customer.created_at)}</td>
                                      <td data-label="Actions" className="table-actions">
                                          <button className="text-button" onClick={() => setHistoryCustomer(customer)}>
                                              History
                                          </button>
                                          {role === "OWNER" && (
                                              <button className="text-button" onClick={() => openEdit(customer)}>
                                                  Edit
                                              </button>
                                          )}
                                      </td>
                                  </tr>
                              ))}
                          </tbody>
                      </table>
                  </div>
              )}
          </section>

          {modal && (
              <Modal title={modal === "create" ? "Register customer" : "Edit customer"} onClose={() => setModal(null)}>
                  <form className="form-stack" onSubmit={submitCustomer}>
                      <CustomerFields register={customerForm.register} errors={customerForm.formState.errors} />
                      {activeError && (
                          <div className="error-banner" role="alert">
                              {activeError.message}
                          </div>
                      )}
                      <div className="form-actions">
                          <button
                              className="primary-button"
                              disabled={createCustomer.isPending || updateCustomer.isPending}
                          >
                              {createCustomer.isPending || updateCustomer.isPending
                                  ? "Saving…"
                                  : modal === "create"
                                    ? "Save customer"
                                    : "Save changes"}
                          </button>
                          <button type="button" className="secondary-button" onClick={() => setModal(null)}>
                              Cancel
                          </button>
                      </div>
                  </form>
              </Modal>
          )}

          {historyCustomer && (
              <Modal title={`Service history · ${historyCustomer.full_name}`} onClose={() => setHistoryCustomer(null)}>
                  {historyQuery.isPending ? (
                      <div className="empty-state">Loading history…</div>
                  ) : historyQuery.error ? (
                      <div className="error-banner">{historyQuery.error.message}</div>
                  ) : !historyQuery.data?.history.length ? (
                      <div className="empty-state">No service history found.</div>
                  ) : (
                      <div className="table-wrap">
                          <table>
                              <thead>
                                  <tr>
                                      <th>Date</th>
                                      <th>Service</th>
                                      <th>Barber</th>
                                      <th>Amount</th>
                                      <th>Sale</th>
                                  </tr>
                              </thead>
                              <tbody>
                                  {historyQuery.data.history.map((item) => (
                                      <tr key={item.sale_item_id}>
                                          <td>{formatDate(item.sold_at)}</td>
                                          <td>{item.service_name}</td>
                                          <td>{item.performed_by}</td>
                                          <td>KSh {Number(item.line_total).toLocaleString()}</td>
                                          <td>{item.sale_number}</td>
                                      </tr>
                                  ))}
                              </tbody>
                          </table>
                      </div>
                  )}
              </Modal>
          )}
      </div>
  );
}
