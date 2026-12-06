import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, Lock, MapPin, Mic, Stethoscope } from 'lucide-react';
import type { DoctorSlot, DoctorWithSlots } from '../types';

interface DoctorSlotGridProps {
  doctors: DoctorWithSlots[];
  mode: 'patient' | 'admin';
  searchQuery?: string;
}

function parseSlotMinutes(slotTime: string): number {
  const m = (slotTime || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return 24 * 60;
  let hour = parseInt(m[1], 10);
  const minute = parseInt(m[2], 10);
  const ampm = m[3].toUpperCase();
  if (ampm === 'AM') {
    hour = hour === 12 ? 0 : hour;
  } else {
    hour = hour === 12 ? 12 : hour + 12;
  }
  return hour * 60 + minute;
}

function getEffectiveSlotStatus(slot: DoctorSlot, nowMinutes: number): 'AVAILABLE' | 'LOCKED' | 'PAST' {
  if (slot.status === 'LOCKED') return 'LOCKED';
  if (slot.status === 'PAST' || slot.is_past) return 'PAST';
  if ((slot.slot_date || 'Today').trim().toLowerCase() === 'today') {
    if (parseSlotMinutes(slot.slot_time) <= nowMinutes) {
      return 'PAST';
    }
  }
  return 'AVAILABLE';
}

export const DoctorSlotGrid: React.FC<DoctorSlotGridProps> = ({
  doctors,
  mode,
  searchQuery = '',
}) => {
  const [selectedDept, setSelectedDept] = useState<string>('All');
  const [selectedDate, setSelectedDate] = useState<'Today' | 'Tomorrow'>('Today');
  const [userPickedDate, setUserPickedDate] = useState(false);
  const [nowTick, setNowTick] = useState<Date>(() => new Date());

  // Re-evaluate past slots automatically every 30 seconds as wall-clock time advances
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const nowMinutes = nowTick.getHours() * 60 + nowTick.getMinutes();
  const currentTimeLabel = nowTick.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  // Compute open counts per day so tabs show Today (N open) | Tomorrow (N open)
  const dayCounts = useMemo(() => {
    let todayOpen = 0;
    let tomorrowOpen = 0;
    for (const d of doctors) {
      for (const s of d.slots) {
        const eff = getEffectiveSlotStatus(s, nowMinutes);
        if (eff === 'AVAILABLE') {
          if ((s.slot_date || 'Today').toLowerCase() === 'tomorrow') tomorrowOpen += 1;
          else todayOpen += 1;
        }
      }
    }
    return { todayOpen, tomorrowOpen };
  }, [doctors, nowMinutes]);

  // If all Today slots have ended (e.g., after 8 PM), default smoothly to Tomorrow unless admin clicked Today
  useEffect(() => {
    if (!userPickedDate && doctors.length > 0 && dayCounts.todayOpen === 0 && dayCounts.tomorrowOpen > 0) {
      setSelectedDate('Tomorrow');
    }
  }, [dayCounts.todayOpen, dayCounts.tomorrowOpen, doctors.length, userPickedDate]);

  const departments = useMemo(() => {
    const unique = Array.from(new Set(doctors.map((d) => d.department)));
    return ['All', ...unique];
  }, [doctors]);

  const filteredDoctors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return doctors.filter((doc) => {
      if (selectedDept !== 'All' && doc.department !== selectedDept) return false;
      if (!q) return true;
      return (
        doc.doctor_name.toLowerCase().includes(q) ||
        doc.department.toLowerCase().includes(q) ||
        doc.room_no.toLowerCase().includes(q) ||
        doc.slots.some(
          (s) =>
            s.slot_time.toLowerCase().includes(q) ||
            (s.token_number && s.token_number.toLowerCase().includes(q)) ||
            (s.booked_by_patient_id && s.booked_by_patient_id.toLowerCase().includes(q))
        )
      );
    });
  }, [doctors, selectedDept, searchQuery]);

  const totals = useMemo(() => {
    let available = 0;
    let booked = 0;
    let past = 0;
    for (const d of doctors) {
      for (const s of d.slots) {
        const sDate = (s.slot_date || 'Today').toLowerCase();
        if (sDate !== selectedDate.toLowerCase()) continue;
        const eff = getEffectiveSlotStatus(s, nowMinutes);
        if (eff === 'LOCKED') booked += 1;
        else if (eff === 'PAST') past += 1;
        else available += 1;
      }
    }
    return { total: available + booked + past, available, booked, past };
  }, [doctors, nowMinutes, selectedDate]);

  return (
    <section className={`slot-grid-panel ${mode === 'patient' ? 'mode-patient' : 'mode-admin'}`}>
      <header className="slot-grid-header">
        <div>
          <div className="slot-grid-title-row">
            <Stethoscope size={17} className="slot-grid-icon" />
            <h3>{mode === 'patient' ? 'Available Doctors & Live Slots' : 'Doctors Slot Occupancies'}</h3>
          </div>
          <p className="slot-grid-subtitle">
            {mode === 'patient'
              ? `Live schedule for Today & Tomorrow till 8:00 PM (now ${currentTimeLabel}). Say your doctor, date & time aloud to book.`
              : `Authoritative HMIS slot inventory for Today & Tomorrow till 8:00 PM (now ${currentTimeLabel}).`}
          </p>
        </div>
        <div className="date-tab-toggle" role="tablist" aria-label="Select schedule date">
          <button
            type="button"
            role="tab"
            aria-selected={selectedDate === 'Today'}
            className={`date-tab-btn ${selectedDate === 'Today' ? 'active' : ''}`}
            onClick={() => {
              setUserPickedDate(true);
              setSelectedDate('Today');
            }}
          >
            Today <span className="date-tab-count">{dayCounts.todayOpen} open</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selectedDate === 'Tomorrow'}
            className={`date-tab-btn ${selectedDate === 'Tomorrow' ? 'active' : ''}`}
            onClick={() => {
              setUserPickedDate(true);
              setSelectedDate('Tomorrow');
            }}
          >
            Tomorrow <span className="date-tab-count">{dayCounts.tomorrowOpen} open</span>
          </button>
        </div>
      </header>

      {/* Shared Legend: Green = Available, Red = Booked, Grey = Past Today */}
      <div className="slot-legend-bar">
        <div className="slot-legend-items">
          <span className="legend-badge legend-available">
            <span className="legend-dot dot-green" />
            Available ({totals.available})
          </span>
          <span className="legend-badge legend-booked">
            <span className="legend-dot dot-red" />
            Booked ({totals.booked})
          </span>
          <span className="legend-badge legend-past">
            <span className="legend-dot dot-grey" />
            Past ({totals.past})
          </span>
        </div>
        {mode === 'patient' && (
          <span className="voice-book-note">
            <Mic size={12} /> Voice booking only
          </span>
        )}
      </div>

      {/* Department Filter Chips */}
      <div className="dept-filter-row" role="tablist" aria-label="Filter by department">
        {departments.map((dept) => (
          <button
            key={dept}
            type="button"
            role="tab"
            aria-selected={selectedDept === dept}
            className={`dept-chip ${selectedDept === dept ? 'active' : ''}`}
            onClick={() => setSelectedDept(dept)}
          >
            {dept}
          </button>
        ))}
      </div>

      {/* Doctor Cards */}
      <div className="doctor-availability-list">
        {filteredDoctors.map((doc) => {
          const sortedSlots = doc.slots
            .filter((s) => (s.slot_date || 'Today').toLowerCase() === selectedDate.toLowerCase())
            .sort((a, b) => parseSlotMinutes(a.slot_time) - parseSlotMinutes(b.slot_time));
          const totalCount = sortedSlots.length;
          const bookedCount = sortedSlots.filter((s) => getEffectiveSlotStatus(s, nowMinutes) === 'LOCKED').length;
          const pastCount = sortedSlots.filter((s) => getEffectiveSlotStatus(s, nowMinutes) === 'PAST').length;
          const openCount = sortedSlots.filter((s) => getEffectiveSlotStatus(s, nowMinutes) === 'AVAILABLE').length;
          const activeCapacity = Math.max(0, totalCount - pastCount);
          const isFull = openCount === 0;

          return (
            <article key={doc.doctor_id} className={`doctor-slot-card ${isFull ? 'is-full' : ''}`}>
              <div className="doctor-card-head">
                <div className="doctor-avatar-badge" aria-hidden="true">
                  {doc.doctor_name
                    .replace(/^Dr\.\s*/i, '')
                    .split(' ')
                    .map((p) => p[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div className="doctor-card-info">
                  <div className="doctor-name-line">
                    <strong>{doc.doctor_name}</strong>
                    <span className={`doc-status-badge ${isFull ? 'full' : 'avail'}`}>
                      {isFull ? 'No Open Slots' : `${openCount}/${activeCapacity} Open`}
                    </span>
                  </div>
                  <div className="doctor-meta-line">
                    <span className="doc-dept-text">{doc.department}</span>
                    <span>&bull;</span>
                    <span className="doc-room-text">
                      <MapPin size={12} /> {doc.room_no}
                    </span>
                    <span>&bull;</span>
                    <span className="doc-fee-text">₹{doc.fee_inr}</span>
                  </div>
                </div>
              </div>

              <div className="slot-pills-grid" aria-label={`Slots for ${doc.doctor_name}`}>
                {sortedSlots.map((slot) => {
                  const effStatus = getEffectiveSlotStatus(slot, nowMinutes);
                  const isBooked = effStatus === 'LOCKED';
                  const isPast = effStatus === 'PAST';

                  const pillClass = isBooked
                    ? 'slot-red'
                    : isPast
                    ? 'slot-grey'
                    : 'slot-green';

                  const titleText = isBooked
                    ? `Booked (${slot.appointment_id || 'Locked'}${
                        slot.token_number ? ` · ${slot.token_number}` : ''
                      }) — cannot be booked again`
                    : isPast
                    ? `Past slot (${slot.slot_time}) — already passed today`
                    : mode === 'patient'
                    ? `Available (${slot.slot_time}) — say "${doc.doctor_name} at ${slot.slot_time}" aloud to book`
                    : `Available slot ${slot.slot_id} (${slot.slot_time})`;

                  return (
                    <div
                      key={slot.slot_id}
                      className={`shared-slot-pill ${pillClass}`}
                      title={titleText}
                      aria-disabled={isBooked || isPast}
                    >
                      <span className="slot-pill-time">
                        {isBooked ? (
                          <Lock size={11} />
                        ) : isPast ? (
                          <Clock size={11} />
                        ) : (
                          <CheckCircle2 size={11} />
                        )}
                        {slot.slot_time}
                      </span>
                      <span className="slot-pill-tag">
                        {isBooked
                          ? mode === 'admin' && slot.token_number
                            ? slot.token_number
                            : 'Booked'
                          : isPast
                          ? 'Past'
                          : mode === 'admin'
                          ? 'Open'
                          : 'Available'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {mode === 'admin' && (
                <div className="doctor-card-admin-foot">
                  <div className="admin-foot-stats">
                    <span className="foot-stat-item">
                      <CalendarClock size={12} /> Upcoming: <strong className="text-green">{openCount}</strong>
                    </span>
                    <span className="foot-dot" aria-hidden="true">&middot;</span>
                    <span className="foot-stat-item">
                      Booked: <strong className="text-red">{bookedCount}</strong>
                    </span>
                    <span className="foot-dot" aria-hidden="true">&middot;</span>
                    <span className="foot-stat-item">
                      Past: <strong className="text-muted">{pastCount}</strong>
                    </span>
                  </div>
                  <div className="doc-langs-foot">
                    {doc.languages
                      .map((l) => l.split(/\s+\d+\.\s+/)[0].trim())
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                </div>
              )}
            </article>
          );
        })}

        {filteredDoctors.length === 0 && (
          <div className="slot-empty-state">No doctors match this filter.</div>
        )}
      </div>
    </section>
  );
};
