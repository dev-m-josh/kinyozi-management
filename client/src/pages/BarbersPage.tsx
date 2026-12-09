import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Modal } from '../components/Modal';
import { api, type Barber } from '../lib/api'

const createSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9, 'Enter a Kenyan phone number').max(16),
  email: z.string().trim().email('Enter a valid email address').max(254),
  notes: z.string().trim().max(2000),
})
const editSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(16).or(z.literal('')).optional(),
  email: z.string().trim().email('Enter a valid email address').max(254).or(z.literal('')).optional(),
  notes: z.string().trim().max(2000),
})
type CreateBarber = z.infer<typeof createSchema>
type EditBarber = z.infer<typeof editSchema>

export function BarbersPage() {
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Barber | null>(null)
  const queryClient = useQueryClient()
  const barbersQuery = useQuery({
    queryKey: ['barbers'],
    queryFn: () => api<{ barbers: Barber[] }>('/barbers'),
  })
  const createForm = useForm<CreateBarber>({
      resolver: zodResolver(createSchema),
      defaultValues: { fullName: "", phone: "", email: "", notes: "" },
  });
  const editForm = useForm<EditBarber>({
    resolver: zodResolver(editSchema),
    defaultValues: { fullName: '', phone: '', notes: '' },
  })

  const refresh = async () => queryClient.invalidateQueries({ queryKey: ['barbers'] })
  const createBarber = useMutation({
    mutationFn: (values: CreateBarber) => api('/barbers', {
      method: 'POST',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await refresh()
      setCreating(false)
      createForm.reset()
    },
  })
  const updateBarber = useMutation({
    mutationFn: ({ id, values }: { id: string; values: EditBarber }) => api(`/barbers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(values),
    }),
    onSuccess: async () => {
      await refresh()
      setEditing(null)
    },
  });

    const [statusConfirmation, setStatusConfirmation] = useState<{
        id: string;
        name: string;
        status: "ACTIVE" | "INACTIVE";
    } | null>(null);

  const changeStatus = useMutation({
      mutationFn: ({ id, status }: { id: string; status: "ACTIVE" | "INACTIVE" }) =>
          api(`/barbers/${id}`, {
              method: "PATCH",
              body: JSON.stringify({ status }),
          }),
      onSuccess: () => {
          setStatusConfirmation(null);
          refresh();
      },
  });

    const resendActivation = useMutation({
        mutationFn: (id: string) =>
            api<{ message: string }>(`/barbers/${id}/resend-activation`, {
                method: "POST",
            }),
        onSuccess: refresh,
    });

  const openEdit = (barber: Barber) => {
    editForm.reset({
      fullName: barber.full_name,
      phone: barber.phone ?? '',
      email: barber.email ?? '',
      notes: barber.notes ?? '',
    })
    updateBarber.reset()
    setEditing(barber)
  }
  const submitCreate = createForm.handleSubmit((values) => createBarber.mutate(values))
  const submitEdit = editForm.handleSubmit((values) => {
    if (editing) updateBarber.mutate({ id: editing.id, values })
  })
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
                  <p className="eyebrow">Team management</p>
                  <h1>Employed barbers</h1>
              </div>
              <button
                  className="primary-button"
                  onClick={() => {
                      createForm.reset();
                      createBarber.reset();
                      setCreating(true);
                  }}
              >
                  Add barber
              </button>
          </header>
          <section className="panel">
              {barbersQuery.isPending ? (
                  <div className="empty-state">Loading barbers…</div>
              ) : barbersQuery.error ? (
                  <div className="error-banner" role="alert">
                      {barbersQuery.error.message}
                  </div>
              ) : !barbersQuery.data?.barbers.length ? (
                  <div className="empty-state">No barber accounts found.</div>
              ) : (
                  <div className="table-wrap">
                      <table className="barbers-table">
                          <thead>
                              <tr>
                                  <th>Name</th>
                                  <th>Phone</th>
                                  <th>Joined</th>
                                  <th>Status</th>
                                  <th>Notes</th>
                                  <th>Actions</th>
                              </tr>
                          </thead>
                          <tbody>
                              {barbersQuery.data.barbers.map((barber) => (
                                  <tr key={barber.id}>
                                      <td data-label="Name">{barber.full_name}</td>

                                      <td data-label="Phone">{barber.phone}</td>

                                      <td data-label="Joined">{formatDate(barber.joined_at)}</td>

                                      <td data-label="Status">
                                          <span className={`status-pill ${barber.status.toLowerCase()}`}>
                                              {barber.status}
                                          </span>
                                      </td>

                                      <td data-label="Notes">{barber.notes || "—"}</td>

                                      <td className="table-actions">
                                          <button
                                              className="barber-action-button edit-action"
                                              onClick={() => openEdit(barber)}
                                          >
                                              Edit
                                          </button>

                                          {barber.password_setup_required && (
                                              <button
                                                  className="barber-action-button invitation-action"
                                                  disabled={resendActivation.isPending || barber.status !== "ACTIVE"}
                                                  onClick={() => resendActivation.mutate(barber.id)}
                                              >
                                                  {resendActivation.isPending ? "Sending…" : "Resend Invitation"}
                                              </button>
                                          )}

                                          <button
                                              className={`barber-action-button ${
                                                  barber.status === "ACTIVE" ? "deactivate-action" : "activate-action"
                                              }`}
                                              disabled={changeStatus.isPending}
                                              onClick={() =>
                                                  setStatusConfirmation({
                                                      id: barber.id,
                                                      name: barber.full_name,
                                                      status: barber.status === "ACTIVE" ? "INACTIVE" : "ACTIVE",
                                                  })
                                              }
                                          >
                                              {barber.status === "ACTIVE" ? "Deactivate" : "Activate"}
                                          </button>
                                      </td>
                                  </tr>
                              ))}
                          </tbody>
                      </table>
                  </div>
              )}
              {changeStatus.error && (
                  <div className="error-banner inline-error" role="alert">
                      {changeStatus.error.message}
                  </div>
              )}
              {resendActivation.error && (
                  <div className="error-banner inline-error" role="alert">
                      {resendActivation.error.message}
                  </div>
              )}

              {resendActivation.isSuccess && (
                  <div className="form-hint" role="status">
                      {resendActivation.data.message}
                  </div>
              )}
          </section>
          {creating && (
              <Modal title="Add employed barber" onClose={() => setCreating(false)}>
                  <form className="form-stack" onSubmit={submitCreate}>
                      <p className="form-hint">
                          The barber will receive an email with a secure activation link to verify their email address
                          and create their own password.
                      </p>
                      <label>
                          Full name
                          <input {...createForm.register("fullName")} autoComplete="name" />
                      </label>
                      {createForm.formState.errors.fullName && (
                          <small className="field-error">{createForm.formState.errors.fullName.message}</small>
                      )}
                      <label>
                          Kenyan phone number
                          <input
                              type="tel"
                              placeholder="0712 345 678"
                              {...createForm.register("phone")}
                              autoComplete="tel"
                          />
                      </label>
                      <label>
                          Email address
                          <input
                              type="email"
                              placeholder="barber@example.com"
                              {...createForm.register("email")}
                              autoComplete="email"
                          />
                      </label>
                      {createForm.formState.errors.email && (
                          <small className="field-error">{createForm.formState.errors.email.message}</small>
                      )}
                      {createForm.formState.errors.phone && (
                          <small className="field-error">{createForm.formState.errors.phone.message}</small>
                      )}
                      <label>
                          Notes <span className="optional">(optional)</span>
                          <textarea {...createForm.register("notes")} rows={3} />
                      </label>
                      {createForm.formState.errors.notes && (
                          <small className="field-error">{createForm.formState.errors.notes.message}</small>
                      )}
                      {createBarber.error && (
                          <div className="error-banner" role="alert">
                              {createBarber.error.message}
                          </div>
                      )}
                      <div className="form-actions">
                          <button className="primary-button" disabled={createBarber.isPending}>
                              {createBarber.isPending ? "Creating…" : "Create barber account"}
                          </button>
                          <button type="button" className="secondary-button" onClick={() => setCreating(false)}>
                              Cancel
                          </button>
                      </div>
                  </form>
              </Modal>
          )}
          {editing && (
              <Modal title={`Edit ${editing.full_name}`} onClose={() => setEditing(null)}>
                  <form className="form-stack" onSubmit={submitEdit}>
                      <label>
                          Full name
                          <input {...editForm.register("fullName")} />
                      </label>
                      {editForm.formState.errors.fullName && (
                          <small className="field-error">{editForm.formState.errors.fullName.message}</small>
                      )}
                      <label>
                          Kenyan phone number
                          <input type="tel" {...editForm.register("phone")} />
                      </label>
                      <label>
                          Email address
                          <input type="email" {...editForm.register("email")} autoComplete="email" />
                      </label>
                      {editForm.formState.errors.email && (
                          <small className="field-error">{editForm.formState.errors.email.message}</small>
                      )}
                      {editForm.formState.errors.phone && (
                          <small className="field-error">{editForm.formState.errors.phone.message}</small>
                      )}
                      <label>
                          Notes <span className="optional">(optional)</span>
                          <textarea {...editForm.register("notes")} rows={3} />
                      </label>
                      {updateBarber.error && (
                          <div className="error-banner" role="alert">
                              {updateBarber.error.message}
                          </div>
                      )}
                      <div className="form-actions">
                          <button className="primary-button" disabled={updateBarber.isPending}>
                              {updateBarber.isPending ? "Saving…" : "Save changes"}
                          </button>
                          <button type="button" className="secondary-button" onClick={() => setEditing(null)}>
                              Cancel
                          </button>
                      </div>
                  </form>
              </Modal>
          )}
          {statusConfirmation && (
              <Modal
                  title={statusConfirmation.status === "INACTIVE" ? "Deactivate Barber" : "Activate Barber"}
                  onClose={() => setStatusConfirmation(null)}
              >
                  <div className="form-stack">
                      <p>
                          Are you sure you want to{" "}
                          <strong>{statusConfirmation.status === "INACTIVE" ? "deactivate" : "activate"}</strong>{" "}
                          {statusConfirmation.name}?
                      </p>

                      {changeStatus.error && (
                          <div className="error-banner" role="alert">
                              {changeStatus.error.message}
                          </div>
                      )}

                      <div className="form-actions">
                          <button
                              type="button"
                              className="primary-button"
                              disabled={changeStatus.isPending}
                              onClick={() =>
                                  changeStatus.mutate({
                                      id: statusConfirmation.id,
                                      status: statusConfirmation.status,
                                  })
                              }
                          >
                              {changeStatus.isPending
                                  ? "Please wait…"
                                  : statusConfirmation.status === "INACTIVE"
                                    ? "Yes, deactivate"
                                    : "Yes, activate"}
                          </button>

                          <button
                              type="button"
                              className="secondary-button"
                              disabled={changeStatus.isPending}
                              onClick={() => setStatusConfirmation(null)}
                          >
                              Cancel
                          </button>
                      </div>
                  </div>
              </Modal>
          )}
      </div>
  );
}
