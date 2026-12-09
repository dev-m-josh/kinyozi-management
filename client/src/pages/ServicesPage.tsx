import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Modal } from '../components/Modal'
import { api, type Service, type UserRole } from '../lib/api'

const serviceSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(120),
  description: z.string().trim().max(2000),
  price: z.number().finite().min(0, 'Price must be zero or more').max(9999999999.99),
})
type ServiceForm = z.infer<typeof serviceSchema>

export function ServicesPage({ role }: { role: UserRole | null }) {
  const [editing, setEditing] = useState<Service | null>(null)
  const [creating, setCreating] = useState(false)
  const [confirmingStatus, setConfirmingStatus] = useState<Service | null>(null)
  const queryClient = useQueryClient()
  const servicesQuery = useQuery({
    queryKey: ['services', role ?? 'public'],
    queryFn: () => api<{ services: Service[] }>(role ? '/services' : '/public/services'),
  })
  const form = useForm<ServiceForm>({
    resolver: zodResolver(serviceSchema),
    defaultValues: { name: '', description: '', price: 0 },
  })

  const refresh = async () => queryClient.invalidateQueries({ queryKey: ['services'] })
  const createService = useMutation({
    mutationFn: (values: ServiceForm) => api('/services', {
      method: 'POST',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await refresh()
      setCreating(false)
      form.reset()
    },
  })
  const updateService = useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<ServiceForm> & { status?: 'ACTIVE' | 'INACTIVE' } }) =>
      api(`/services/${id}`, { method: 'PATCH', body: JSON.stringify(values) }),
    onSuccess: async (_data, variables) => {
      await refresh()
      if ('status' in variables.values) {
        setConfirmingStatus(null)
      } else {
        setEditing(null)
        form.reset()
      }
    },
  })

  const startCreate = () => {
    form.reset({ name: '', description: '', price: 0 })
    createService.reset()
    setEditing(null)
    setCreating(true)
  }
  const startEdit = (service: Service) => {
    form.reset({ name: service.name, description: service.description ?? '', price: Number(service.price) })
    updateService.reset()
    setCreating(false)
    setEditing(service)
  }
  const requestStatusChange = (service: Service) => {
    updateService.reset()
    setConfirmingStatus(service)
  }
  const confirmStatusChange = () => {
    if (!confirmingStatus) return
    updateService.mutate({
      id: confirmingStatus.id,
      values: { status: confirmingStatus.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' },
    })
  }
  const submit = form.handleSubmit((values) => {
    if (creating) createService.mutate(values)
    if (editing) updateService.mutate({ id: editing.id, values })
  })
  const error = createService.error ?? updateService.error

  return (
      <div className="page-stack">
          <header className="page-heading">
              <div>
                  <p className="eyebrow">Menu and pricing</p>
                  <h1>Services</h1>
              </div>
              {role === "OWNER" && (
                  <button className="primary-button" onClick={startCreate}>
                      Add service
                  </button>
              )}
          </header>
          <section className="panel">
              {servicesQuery.isPending ? (
                  <div className="empty-state">Loading services…</div>
              ) : servicesQuery.error ? (
                  <div className="error-banner" role="alert">
                      {servicesQuery.error.message}
                  </div>
              ) : !servicesQuery.data?.services.length ? (
                  <div className="empty-state">No services configured yet.</div>
              ) : (
                  <div className="table-wrap">
                      <table className="services-table">
                          <thead>
                              <tr>
                                  <th>Service</th>
                                  <th>Description</th>
                                  <th>Price</th>
                                  {role && <th>Status</th>}
                                  {role === "OWNER" && <th>Actions</th>}
                              </tr>
                          </thead>
                          <tbody>
                              {servicesQuery.data.services.map((service) => (
                                  <tr key={service.id}>
                                      <td data-label="Service">{service.name}</td>
                                      <td data-label="Description">{service.description || "—"}</td>
                                      <td data-label="Price">KSh {Number(service.price).toLocaleString()}</td>
                                      {role && (
                                          <td data-label="Status">
                                              <span className={`status-pill ${service.status.toLowerCase()}`}>
                                                  {service.status}
                                              </span>
                                          </td>
                                      )}
                                      {role === "OWNER" && (
                                          <td data-label="Actions" className="table-actions">
                                              <button
                                                  className="service-edit-button"
                                                  onClick={() => startEdit(service)}
                                              >
                                                  Edit
                                              </button>
                                              <button
                                                  className={`service-status-button ${service.status === "ACTIVE" ? "text-button-danger" : "text-button-success"}`}
                                                  type="button"
                                                  disabled={updateService.isPending}
                                                  onClick={() => requestStatusChange(service)}
                                              >
                                                  {service.status === "ACTIVE" ? "Deactivate" : "Activate"}
                                              </button>
                                          </td>
                                      )}
                                  </tr>
                              ))}
                          </tbody>
                      </table>
                  </div>
              )}
              {updateService.error && !editing && !confirmingStatus && (
                  <div className="error-banner inline-error" role="alert">
                      {updateService.error.message}
                  </div>
              )}
          </section>

          {confirmingStatus && (
              <Modal
                  title={confirmingStatus.status === "ACTIVE" ? "Deactivate service?" : "Activate service?"}
                  onClose={() => setConfirmingStatus(null)}
              >
                  <div className="form-stack">
                      <p className="confirmation-copy">
                          Are you sure you want to {confirmingStatus.status === "ACTIVE" ? "deactivate" : "activate"}{" "}
                          <strong>{confirmingStatus.name}</strong>?
                          {confirmingStatus.status === "ACTIVE"
                              ? " It will no longer be available when recording new sales."
                              : " It will be available when recording new sales."}
                      </p>
                      {updateService.error && (
                          <div className="error-banner" role="alert">
                              {updateService.error.message}
                          </div>
                      )}
                      <div className="form-actions">
                          <button
                              className={confirmingStatus.status === "ACTIVE" ? "danger-button" : "success-button"}
                              type="button"
                              disabled={updateService.isPending}
                              onClick={confirmStatusChange}
                          >
                              {updateService.isPending
                                  ? "Updating…"
                                  : confirmingStatus.status === "ACTIVE"
                                    ? "Yes, deactivate"
                                    : "Yes, activate"}
                          </button>
                          <button
                              type="button"
                              className="secondary-button"
                              disabled={updateService.isPending}
                              onClick={() => setConfirmingStatus(null)}
                          >
                              Cancel
                          </button>
                      </div>
                  </div>
              </Modal>
          )}

          {(creating || editing) && (
              <Modal
                  title={creating ? "Add service" : "Edit service"}
                  onClose={() => {
                      setCreating(false);
                      setEditing(null);
                  }}
              >
                  <form className="form-stack" onSubmit={submit}>
                      <label>
                          Service name
                          <input
                              {...form.register("name", {
                                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                                      const formatted = event.target.value
                                          .toLowerCase()
                                          .replace(
                                              /(^|[\s'-])(\p{L})/gu,
                                              (_match: string, separator: string, letter: string) =>
                                                  separator + letter.toUpperCase(),
                                          );

                                      event.target.value = formatted;
                                  },
                              })}
                          />
                      </label>
                      {form.formState.errors.name && (
                          <small className="field-error">{form.formState.errors.name.message}</small>
                      )}
                      <label>
                          Description <span className="optional">(optional)</span>
                          <textarea {...form.register("description")} rows={3} />
                      </label>
                      {form.formState.errors.description && (
                          <small className="field-error">{form.formState.errors.description.message}</small>
                      )}
                      <label>
                          Price (KES)
                          <input
                              type="number"
                              step="0.01"
                              min="0"
                              {...form.register("price", { valueAsNumber: true })}
                          />
                      </label>
                      {form.formState.errors.price && (
                          <small className="field-error">{form.formState.errors.price.message}</small>
                      )}
                      {error && (
                          <div className="error-banner" role="alert">
                              {error.message}
                          </div>
                      )}
                      <div className="form-actions">
                          <button
                              className="primary-button"
                              disabled={createService.isPending || updateService.isPending}
                          >
                              {createService.isPending || updateService.isPending
                                  ? "Saving…"
                                  : creating
                                    ? "Create service"
                                    : "Save changes"}
                          </button>
                          <button
                              type="button"
                              className="secondary-button"
                              onClick={() => {
                                  setCreating(false);
                                  setEditing(null);
                              }}
                          >
                              Cancel
                          </button>
                      </div>
                  </form>
              </Modal>
          )}
      </div>
  );
}
