import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarCheck,
  CalendarDays,
  Clock,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  RefreshCw,
  Search,
  Stethoscope,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AdminLoginResponse,
  AdminOverviewResponse,
  AdminPatientRecord,
  DoctorWithSlots,
  QueueStatus,
} from '../types';
import { DoctorSlotGrid } from './DoctorSlotGrid';

type AdminNav = 'dashboard' | 'appointments' | 'doctors' | 'queue' | 'patients';

interface AdminPortalProps {
  hospitalName: string;
  admin: AdminLoginResponse;
  overview: AdminOverviewResponse | null;
  doctors: DoctorWithSlots[];
  patients: AdminPatientRecord[];
  onRefreshAll: () => Promise<void>;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

const QUEUE_STATUS_STEPS: QueueStatus[] = ['Waiting', 'Called', 'In consultation', 'Completed'];

function nextQueueStatus(current: QueueStatus): QueueStatus | null {
  const idx = QUEUE_STATUS_STEPS.indexOf(current);
  if (idx < 0 || idx >= QUEUE_STATUS_STEPS.length - 1) return null;
  return QUEUE_STATUS_STEPS[idx + 1];
}

function queueBadgeClass(status: QueueStatus): string {
  switch (status) {
    case 'Called':
      return 'q-badge q-called';
    case 'In consultation':
      return 'q-badge q-consult';
    case 'Completed':
      return 'q-badge q-done';
    default:
      return 'q-badge q-waiting';
  }
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  hospitalName,
  admin,
  overview,
  doctors,
  patients,
  onRefreshAll,
  onLogout,
  onToast,
}) => {
  const [activeNav, setActiveNav] = useState<AdminNav>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingAptId, setUpdatingAptId] = useState<string | null>(null);

  const kpis = overview?.kpis ?? {
    total_bookings_today: 0,
    available_doctors: doctors.length,
    total_doctors: doctors.length,
    fully_booked_doctors: 0,
    slots_occupied: 0,
    slots_available: 0,
    total_slots: 0,
    occupancy_percent: 0,
    patients_waiting: 0,
  };

  const todayAppointments = overview?.today_appointments ?? [];
  const doctorAvailability = overview?.doctor_availability ?? [];
  const waitingQueue = overview?.waiting_queue ?? [];

  const filteredAppointments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return todayAppointments;
    return todayAppointments.filter(
      (a) =>
        a.patient_name.toLowerCase().includes(q) ||
        a.patient_id.toLowerCase().includes(q) ||
        a.doctor_name.toLowerCase().includes(q) ||
        a.department.toLowerCase().includes(q) ||
        a.token_number.toLowerCase().includes(q) ||
        a.appointment_id.toLowerCase().includes(q) ||
        a.room_no.toLowerCase().includes(q)
    );
  }, [todayAppointments, searchQuery]);

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return waitingQueue;
    return waitingQueue.filter(
      (a) =>
        a.patient_name.toLowerCase().includes(q) ||
        a.token_number.toLowerCase().includes(q) ||
        a.doctor_name.toLowerCase().includes(q) ||
        a.room_no.toLowerCase().includes(q)
    );
  }, [waitingQueue, searchQuery]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        p.full_name.toLowerCase().includes(q) ||
        p.patient_id.toLowerCase().includes(q) ||
        p.phone_masked.toLowerCase().includes(q)
    );
  }, [patients, searchQuery]);

  const handleQueueStatusChange = async (appointmentId: string, nextStatus: QueueStatus) => {
    setUpdatingAptId(appointmentId);
    try {
      await api.updateQueueStatus(appointmentId, nextStatus);
      onToast(`Updated ${appointmentId} queue status to "${nextStatus}".`);
      await onRefreshAll();
    } catch (err) {
      onToast(`Queue update failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUpdatingAptId(null);
    }
  };

  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  // SVG Ring math for Slots Occupied KPI
  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (kpis.occupancy_percent / 100) * ringCircumference;

  return (
    <div className="admin-layout">
      {/* Dark Navy Left Sidebar Navigation — Strictly Hospital Operations (NO voice panel) */}
      <aside className="admin-sidebar" aria-label="Admin Portal Navigation">
        <div className="admin-sidebar-brand">
          <div className="brand-cross-badge sm" aria-hidden="true">
            <span>+</span>
          </div>
          <div>
            <strong>Aarogya Desk AI</strong>
            <span>{hospitalName}</span>
          </div>
        </div>

        <nav className="admin-nav-list">
          <button
            type="button"
            className={`admin-nav-item ${activeNav === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveNav('dashboard')}
          >
            <LayoutDashboard size={17} />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            className={`admin-nav-item ${activeNav === 'appointments' ? 'active' : ''}`}
            onClick={() => setActiveNav('appointments')}
          >
            <CalendarDays size={17} />
            <span>Appointments</span>
            {todayAppointments.length > 0 && (
              <span className="nav-count-pill">{todayAppointments.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`admin-nav-item ${activeNav === 'doctors' ? 'active' : ''}`}
            onClick={() => setActiveNav('doctors')}
          >
            <Stethoscope size={17} />
            <span>Doctors &amp; Schedule</span>
          </button>

          <button
            type="button"
            className={`admin-nav-item ${activeNav === 'queue' ? 'active' : ''}`}
            onClick={() => setActiveNav('queue')}
          >
            <ListOrdered size={17} />
            <span>Waiting Queue</span>
            {kpis.patients_waiting > 0 && (
              <span className="nav-count-pill amber">{kpis.patients_waiting}</span>
            )}
          </button>

          <button
            type="button"
            className={`admin-nav-item ${activeNav === 'patients' ? 'active' : ''}`}
            onClick={() => setActiveNav('patients')}
          >
            <Users size={17} />
            <span>Patient Records</span>
          </button>
        </nav>

        <div className="admin-sidebar-footer">
          <div className="admin-staff-card">
            <div className="admin-avatar-circle">AD</div>
            <div>
              <strong>{admin.staff_name}</strong>
              <span>{admin.phone_masked}</span>
            </div>
          </div>

          <button type="button" className="sidebar-action-btn danger" onClick={onLogout}>
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="admin-main-shell">
        {/* Top Bar */}
        <header className="admin-topbar">
          <div>
            <h1>Hospital Reception Operations</h1>
            <p className="admin-topbar-sub">
              Live Overview &bull; Real-Time Slot Occupancy &bull; Waiting Queue (Operations Only)
            </p>
          </div>

          <div className="admin-topbar-right">
            <div className="admin-search-box">
              <Search size={15} />
              <input
                type="search"
                aria-label="Search patient, doctor, or token"
                placeholder="Search patient, doctor, token…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <span className="admin-date-pill">
              <Clock size={13} /> {todayFormatted}
            </span>

            <button
              type="button"
              className="btn-admin-refresh"
              onClick={() => void onRefreshAll()}
              title="Refresh live hospital data"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="admin-content">
          {/* VIEW 1: DASHBOARD */}
          {activeNav === 'dashboard' && (
            <>
              {/* 4 Top KPI Cards matching PDF pages 1 & 5 */}
              <section className="admin-kpi-grid" aria-label="Hospital Operations KPIs">
                <article className="admin-kpi-card">
                  <div className="kpi-icon-box kpi-blue">
                    <CalendarCheck size={20} />
                  </div>
                  <div className="kpi-body">
                    <span className="kpi-label">Total Bookings Today</span>
                    <div className="kpi-val-row">
                      <strong>{kpis.total_bookings_today}</strong>
                      <span className="kpi-trend-pill">Live HMIS</span>
                    </div>
                    <span className="kpi-sub">
                      {kpis.slots_available} open slots remaining today
                    </span>
                  </div>
                </article>

                <article className="admin-kpi-card">
                  <div className="kpi-icon-box kpi-green">
                    <Stethoscope size={20} />
                  </div>
                  <div className="kpi-body">
                    <span className="kpi-label">Available Doctors</span>
                    <div className="kpi-val-row">
                      <strong>
                        {kpis.available_doctors} <small>/ {kpis.total_doctors}</small>
                      </strong>
                    </div>
                    <span className="kpi-sub">
                      {kpis.fully_booked_doctors === 0
                        ? 'Currently on duty · 0 fully booked'
                        : `${kpis.fully_booked_doctors} fully booked doctor${
                            kpis.fully_booked_doctors > 1 ? 's' : ''
                          }`}
                    </span>
                  </div>
                </article>

                <article className="admin-kpi-card kpi-ring-card">
                  <div className="kpi-icon-box kpi-rose">
                    <BarChart3 size={20} />
                  </div>
                  <div className="kpi-body">
                    <span className="kpi-label">Slots Occupied</span>
                    <div className="kpi-val-row">
                      <strong>
                        {kpis.slots_occupied} <small>/ {kpis.total_slots}</small>
                      </strong>
                    </div>
                    <span className="kpi-sub">Green = open &middot; Red = booked</span>
                  </div>
                  <div className="kpi-ring-wrap" aria-label={`${kpis.occupancy_percent}% slots occupied`}>
                    <svg width="56" height="56" viewBox="0 0 56 56">
                      <circle className="ring-bg" cx="28" cy="28" r={ringRadius} />
                      <circle
                        className="ring-fg"
                        cx="28"
                        cy="28"
                        r={ringRadius}
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringOffset}
                      />
                    </svg>
                    <span className="ring-text">{kpis.occupancy_percent}%</span>
                  </div>
                </article>

                <article className="admin-kpi-card">
                  <div className="kpi-icon-box kpi-amber">
                    <Users size={20} />
                  </div>
                  <div className="kpi-body">
                    <span className="kpi-label">Patients Waiting</span>
                    <div className="kpi-val-row">
                      <strong>{kpis.patients_waiting}</strong>
                    </div>
                    <span className="kpi-sub">Active OPD lobby queue</span>
                  </div>
                </article>
              </section>

              {/* Main 2-Column Dashboard Grid */}
              <div className="admin-dash-grid">
                {/* Today's Appointments Card */}
                <section className="admin-panel-card">
                  <div className="admin-panel-head">
                    <div>
                      <h2>Today&apos;s Booked Appointments</h2>
                      <p>Real-time bookings committed from Patient Reception</p>
                    </div>
                    <button
                      type="button"
                      className="btn-link-view"
                      onClick={() => setActiveNav('appointments')}
                    >
                      View All &rarr;
                    </button>
                  </div>

                  {filteredAppointments.length === 0 ? (
                    <div className="admin-empty-box">
                      <CalendarDays size={24} />
                      <strong>No live bookings yet today.</strong>
                      <p>
                        When a patient books via voice in the Patient Portal, the appointment appears here
                        instantly and turns its slot Red across both portals.
                      </p>
                    </div>
                  ) : (
                    <div className="table-scroll">
                      <table className="admin-table">
                        <thead>
                          <tr>
                            <th>Time</th>
                            <th>Token</th>
                            <th>Patient</th>
                            <th>Doctor</th>
                            <th>Room</th>
                            <th>Queue Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAppointments.slice(0, 7).map((apt) => (
                            <tr key={apt.appointment_id}>
                              <td>
                                <strong>{apt.slot_time}</strong>
                                <div className="cell-sub">{apt.slot_date}</div>
                              </td>
                              <td>
                                <span className="token-mini-badge">{apt.token_number}</span>
                              </td>
                              <td>
                                <strong>{apt.patient_name}</strong>
                                <div className="cell-sub">{apt.patient_id}</div>
                              </td>
                              <td>
                                <strong>{apt.doctor_name}</strong>
                                <div className="cell-sub">{apt.department}</div>
                              </td>
                              <td>{apt.room_no}</td>
                              <td>
                                <span className={queueBadgeClass(apt.queue_status)}>
                                  {apt.queue_status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Right Column: Doctor Availability Summary + Waiting Queue */}
                <div className="admin-dash-side">
                  <section className="admin-panel-card">
                    <div className="admin-panel-head">
                      <div>
                        <h2>Doctor Availability</h2>
                        <p>Total, booked &amp; remaining slots</p>
                      </div>
                      <button
                        type="button"
                        className="btn-link-view"
                        onClick={() => setActiveNav('doctors')}
                      >
                        View All &rarr;
                      </button>
                    </div>

                    <div className="doc-summary-list">
                      {doctorAvailability.map((doc) => (
                        <div key={doc.doctor_id} className="doc-summary-row">
                          <div>
                            <strong>{doc.doctor_name}</strong>
                            <div className="cell-sub">
                              {doc.department} &middot; {doc.room_no}
                            </div>
                          </div>
                          <div className="doc-summary-counts">
                            <span
                              className={`avail-pill ${
                                doc.is_fully_booked ? 'pill-red' : 'pill-green'
                              }`}
                            >
                              {doc.is_fully_booked
                                ? `0 / ${doc.total_slots} Full`
                                : `${doc.remaining_slots} / ${doc.total_slots} Open`}
                            </span>
                            <span className="cell-sub">{doc.booked_slots} booked</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="admin-panel-card">
                    <div className="admin-panel-head">
                      <div>
                        <h2>Waiting Queue</h2>
                        <p>Live OPD token progression</p>
                      </div>
                      <button
                        type="button"
                        className="btn-link-view"
                        onClick={() => setActiveNav('queue')}
                      >
                        Manage &rarr;
                      </button>
                    </div>

                    {filteredQueue.length === 0 ? (
                      <div className="admin-empty-compact">No patients waiting in queue right now.</div>
                    ) : (
                      <div className="queue-mini-list">
                        {filteredQueue.slice(0, 5).map((q) => {
                          const nextSt = nextQueueStatus(q.queue_status);
                          return (
                            <div key={q.appointment_id} className="queue-mini-row">
                              <span className="token-mini-badge">{q.token_number}</span>
                              <div className="queue-mini-info">
                                <strong>{q.patient_name}</strong>
                                <span>
                                  {q.doctor_name} &middot; {q.room_no}
                                </span>
                              </div>
                              <span className={queueBadgeClass(q.queue_status)}>{q.queue_status}</span>
                              {nextSt && (
                                <button
                                  type="button"
                                  className="btn-queue-step"
                                  disabled={updatingAptId === q.appointment_id}
                                  onClick={() => void handleQueueStatusChange(q.appointment_id, nextSt)}
                                >
                                  &rarr; {nextSt}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </>
          )}

          {/* VIEW 2: APPOINTMENTS */}
          {activeNav === 'appointments' && (
            <section className="admin-panel-card">
              <div className="admin-panel-head">
                <div>
                  <h2>Today&apos;s Appointments ({filteredAppointments.length})</h2>
                  <p>Authoritative atomic bookings from Patient Reception</p>
                </div>
              </div>

              {filteredAppointments.length === 0 ? (
                <div className="admin-empty-box">
                  <CalendarDays size={26} />
                  <strong>No appointments booked yet.</strong>
                  <p>Bookings created in the Patient Portal sync here automatically.</p>
                </div>
              ) : (
                <div className="table-scroll">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Appointment ID</th>
                        <th>Token</th>
                        <th>Patient (PII-Safe)</th>
                        <th>Doctor &amp; Dept</th>
                        <th>Time &amp; Room</th>
                        <th>Queue Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAppointments.map((apt) => (
                        <tr key={apt.appointment_id}>
                          <td>
                            <code className="code-id">{apt.appointment_id}</code>
                          </td>
                          <td>
                            <span className="token-mini-badge">{apt.token_number}</span>
                          </td>
                          <td>
                            <strong>{apt.patient_name}</strong>
                            <div className="cell-sub">
                              {apt.patient_id} &middot; {apt.phone_masked}
                            </div>
                          </td>
                          <td>
                            <strong>{apt.doctor_name}</strong>
                            <div className="cell-sub">{apt.department}</div>
                          </td>
                          <td>
                            <strong>
                              {apt.slot_date} &middot; {apt.slot_time}
                            </strong>
                            <div className="cell-sub">{apt.room_no}</div>
                          </td>
                          <td>
                            <span className={queueBadgeClass(apt.queue_status)}>
                              {apt.queue_status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* VIEW 3: DOCTORS & SCHEDULE (Shared Green/Red/Grey Live Slot Grid) */}
          {activeNav === 'doctors' && (
            <div className="admin-stack">
              <DoctorSlotGrid
                doctors={doctors}
                mode="admin"
                searchQuery={searchQuery}
              />
            </div>
          )}

          {/* VIEW 4: WAITING QUEUE */}
          {activeNav === 'queue' && (
            <div className="admin-stack">
              <div className="queue-view-toolbar">
                <div>
                  <h2>OPD Waiting Queue Management</h2>
                  <p>
                    Update token progress: Waiting &rarr; Called &rarr; In consultation &rarr; Completed.
                  </p>
                </div>
              </div>

              <section className="admin-panel-card">
                {todayAppointments.length === 0 ? (
                  <div className="admin-empty-box">
                    <ListOrdered size={26} />
                    <strong>Waiting queue is currently clear.</strong>
                    <p>New voice bookings from the Patient Portal automatically enter the queue as Waiting.</p>
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Token No.</th>
                          <th>Patient (Privacy-Safe)</th>
                          <th>Doctor</th>
                          <th>Appt Time</th>
                          <th>Room</th>
                          <th>Queue Status</th>
                          <th>Update Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAppointments.map((apt) => (
                          <tr key={apt.appointment_id}>
                            <td>
                              <span className="token-mini-badge lg">{apt.token_number}</span>
                            </td>
                            <td>
                              <strong>{apt.patient_name}</strong>
                              <div className="cell-sub">{apt.patient_id}</div>
                            </td>
                            <td>
                              <strong>{apt.doctor_name}</strong>
                              <div className="cell-sub">{apt.department}</div>
                            </td>
                            <td>{apt.slot_time}</td>
                            <td>{apt.room_no}</td>
                            <td>
                              <span className={queueBadgeClass(apt.queue_status)}>
                                {apt.queue_status}
                              </span>
                            </td>
                            <td>
                              <select
                                aria-label={`Queue status for ${apt.token_number}`}
                                className="queue-status-select"
                                value={apt.queue_status}
                                disabled={updatingAptId === apt.appointment_id}
                                onChange={(e) =>
                                  void handleQueueStatusChange(
                                    apt.appointment_id,
                                    e.target.value as QueueStatus
                                  )
                                }
                              >
                                {QUEUE_STATUS_STEPS.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* VIEW 5: PATIENT RECORDS */}
          {activeNav === 'patients' && (
            <section className="admin-panel-card">
              <div className="admin-panel-head">
                <div>
                  <h2>Verified HMIS Patient Records ({filteredPatients.length})</h2>
                  <p>Role-based privacy-safe view with masked mobile numbers &amp; ABHA IDs</p>
                </div>
              </div>

              <div className="table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>UHID</th>
                      <th>Patient Name</th>
                      <th>Age / Gender</th>
                      <th>Masked Mobile</th>
                      <th>Masked ABHA ID</th>
                      <th>Language</th>
                      <th>Bookings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPatients.map((p) => (
                      <tr key={p.patient_id}>
                        <td>
                          <code className="code-id">{p.patient_id}</code>
                        </td>
                        <td>
                          <strong>{p.full_name}</strong>
                        </td>
                        <td>
                          {p.age} yrs &middot; {p.gender}
                        </td>
                        <td>{p.phone_masked}</td>
                        <td>
                          <span>{p.abha_id_masked}</span>
                          {p.abha_verified && <span className="abha-ok-pill">ABHA Verified</span>}
                        </td>
                        <td>{p.preferred_language}</td>
                        <td>
                          <strong>{p.appointments_count}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
};
