import React, { useRef, useState } from 'react';
import { CheckCircle2, Database, Download, FileText, Hash, Upload } from 'lucide-react';
import type { DoctorWithSlots, RosterIngestResponse } from '../types';

interface RosterModalProps {
  doctors: DoctorWithSlots[];
  cacheEntries: Array<{
    md5_hash: string;
    filename: string;
    page_count: number;
    character_count: number;
    parser_model: string;
    ingested_at: string;
    hit_count: number;
  }>;
  lastIngest: RosterIngestResponse | null;
  busy: boolean;
  onIngestSample: () => void;
  onUploadPdf: (file: File) => void;
}

export const RosterModal: React.FC<RosterModalProps> = ({
  doctors,
  cacheEntries,
  lastIngest,
  busy,
  onIngestSample,
  onUploadPdf,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = (file?: File) => {
    if (!file) return;
    onUploadPdf(file);
  };

  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h2>Hospital Roster &amp; Desk Policy Ingestion (PyMuPDF + MD5 Cache)</h2>
          <p>
            Zero-truncation PDF parsing grounded into live OPD slots. Re-uploading an unchanged PDF across OPD desks
            hits the MD5 Content-Hash Cache at <strong>₹0 repeat LLM token cost</strong>.
          </p>
        </div>
        <div className="surface-actions">
          <a
            href="/api/roster/sample-pdf"
            download="city_hospital_opd_roster.pdf"
            className="btn-outline"
          >
            <Download size={14} /> Download Sample Roster PDF
          </a>
          <button
            type="button"
            disabled={busy}
            className="btn-primary-solid"
            onClick={onIngestSample}
          >
            <FileText size={14} />
            {busy ? 'Parsing...' : 'Ingest Sample Roster (Click 2x for MD5 Cache Hit!)'}
          </button>
        </div>
      </div>

      {/* Upload Dropzone */}
      <div
        className={`pdf-dropzone ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
      >
        <Upload size={22} />
        <div>
          <strong>Drop Hospital OPD Doctor Roster PDF here</strong> or{' '}
          <button
            type="button"
            className="link-btn"
            onClick={() => fileRef.current?.click()}
          >
            browse file
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </div>

      {/* Last Ingestion Result Banner */}
      {lastIngest && (
        <div className={`ingest-banner ${lastIngest.cache_hit ? 'cache-hit' : 'cache-miss'}`}>
          <div className="ingest-banner-top">
            <span className="ingest-pill">
              {lastIngest.cache_hit ? '⚡ MD5 CACHE HIT — ₹0.00 REPEAT LLM COST' : '✓ ZERO-TRUNCATION PDF PARSED'}
            </span>
            <code>MD5: {lastIngest.md5_hash}</code>
          </div>
          <div className="ingest-metrics">
            <span>File: <strong>{lastIngest.filename}</strong></span>
            <span>Pages: <strong>{lastIngest.page_count}</strong> ({lastIngest.character_count} chars)</span>
            <span>Doctors: <strong>{lastIngest.doctors_loaded}</strong></span>
            <span>Slots: <strong>{lastIngest.slots_loaded}</strong></span>
            <span>Policy Rules: <strong>{lastIngest.rules_count}</strong></span>
            <span>LLM Cost: <strong>₹{lastIngest.llm_token_cost_inr.toFixed(2)}</strong></span>
            <span>Planner: <code>{lastIngest.parser_model}</code></span>
          </div>
        </div>
      )}

      {/* Grounded Doctor Roster & Live Atomic Slot Table */}
      <section className="roster-table-card">
        <div className="roster-table-header">
          <Database size={16} />
          <h3>Live Grounded Doctor Roster &amp; Atomic Slot Locks ({doctors.length} Specialists)</h3>
        </div>
        <div className="table-scroll">
          <table className="roster-table">
            <thead>
              <tr>
                <th>Doctor</th>
                <th>Department</th>
                <th>Room</th>
                <th>Fee</th>
                <th>Languages</th>
                <th>Today&apos;s Live OPD Slots (Green = Open, Red = Booked, Grey = Past)</th>
              </tr>
            </thead>
            <tbody>
              {doctors.map((doc) => (
                <tr key={doc.doctor_id}>
                  <td>
                    <strong>{doc.doctor_name}</strong>
                    <div className="sub-code">{doc.doctor_id}</div>
                  </td>
                  <td>{doc.department}</td>
                  <td>{doc.room_no}</td>
                  <td>₹{doc.fee_inr}</td>
                  <td>{doc.languages.join(', ')}</td>
                  <td>
                    <div className="slot-chip-list">
                      {doc.slots.map((s) => (
                        <span
                          key={s.slot_id}
                          className={`slot-chip ${
                            s.status === 'LOCKED' ? 'locked' : s.status === 'PAST' ? 'past' : 'open'
                          }`}
                          title={
                            s.status === 'LOCKED'
                              ? `Locked by ${s.booked_by_patient_id} (${s.appointment_id}, ${s.token_number})`
                              : s.status === 'PAST'
                              ? `Past slot (${s.slot_time})`
                              : `Available (${s.slot_id})`
                          }
                        >
                          {s.slot_time}
                          <small>
                            {s.status === 'LOCKED'
                              ? ` ${s.token_number}`
                              : s.status === 'PAST'
                              ? ' Past'
                              : ` ${s.slot_id}`}
                          </small>
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* MD5 Content-Hash Cache Ledger */}
      {cacheEntries.length > 0 && (
        <section className="roster-table-card">
          <div className="roster-table-header">
            <Hash size={16} />
            <h3>MD5 Content-Hash Deduplication Cache Ledger</h3>
          </div>
          <div className="cache-list">
            {cacheEntries.map((c) => (
              <div key={c.md5_hash} className="cache-row">
                <CheckCircle2 size={15} className="v-icon-teal" />
                <strong>{c.filename}</strong>
                <code>{c.md5_hash}</code>
                <span>{c.page_count} pg &bull; {c.character_count} chars</span>
                <span className="cache-hits-badge">Cache Hits: {c.hit_count} (Saved ₹{(c.hit_count * 0.15).toFixed(2)})</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
