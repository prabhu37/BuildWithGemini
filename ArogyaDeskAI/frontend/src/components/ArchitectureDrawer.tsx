import React from 'react';
import { Cpu, IndianRupee, Lock, Server } from 'lucide-react';
import type { KioskConfig } from '../types';

interface ArchitectureDrawerProps {
  config: KioskConfig | null;
}

export const ArchitectureDrawer: React.FC<ArchitectureDrawerProps> = ({ config }) => {
  const econ = config?.unit_economics;

  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h2>Solution Architecture, Gemini Enterprise &amp; Unit Economics</h2>
          <p>
            Cloud Run single-container deployment (Nginx + FastAPI `:8000` + SSRF-hardened Node.js 20 Proxy `:5001`)
            automating hospital reception at <strong>₹{econ?.cost_per_booking_inr ?? 2.45}/booking</strong>.
          </p>
        </div>
      </div>

      <div className="arch-kpi-grid">
        <div className="arch-kpi green">
          <IndianRupee size={18} />
          <div className="arch-kpi-val">₹{econ?.cost_per_booking_inr ?? 2.45} ($0.029)</div>
          <div className="arch-kpi-lbl">Total Variable COGS / 3-Min Live Booking</div>
        </div>
        <div className="arch-kpi blue">
          <Cpu size={18} />
          <div className="arch-kpi-val">{econ?.gross_margin_range ?? '63%-78%'}</div>
          <div className="arch-kpi-lbl">B2B SaaS Gross Margin (₹19,999/OPD wing/mo)</div>
        </div>
        <div className="arch-kpi purple">
          <Server size={18} />
          <div className="arch-kpi-val">{econ?.reception_cost_savings ?? '>85%'}</div>
          <div className="arch-kpi-lbl">Reception Cost Savings vs ₹50k–₹75k/mo Staff</div>
        </div>
        <div className="arch-kpi teal">
          <Lock size={18} />
          <div className="arch-kpi-val">SSRF + PII Guarded</div>
          <div className="arch-kpi-lbl">Host Allow-List, URI Exfil Block &amp; NABH Audit</div>
        </div>
      </div>

      {/* Unit Economics Table (Slide 10) */}
      <section className="roster-table-card">
        <div className="roster-table-header">
          <IndianRupee size={16} />
          <h3>Estimated Implementation Cost &amp; Hospital Unit Economics (INR / USD)</h3>
        </div>
        <div className="table-scroll">
          <table className="roster-table">
            <thead>
              <tr>
                <th>Cost Component (Cloud &amp; AI COGS)</th>
                <th>Usage Basis (Per 3-Min Booking Call)</th>
                <th>Cost / Booking</th>
                <th>3,000 Bookings / Mo (1 Clinic)</th>
                <th>30,000 Bookings / Mo (Hospital)</th>
              </tr>
            </thead>
            <tbody>
              {(econ?.breakdown ?? []).map((row) => (
                <tr key={row.component}>
                  <td><strong>{row.component}</strong></td>
                  <td>{row.basis}</td>
                  <td>₹{row.per_booking_inr.toFixed(2)} (${row.per_booking_usd.toFixed(3)})</td>
                  <td>₹{Math.round(row.per_booking_inr * 3000).toLocaleString('en-IN')}</td>
                  <td>₹{Math.round(row.per_booking_inr * 30000).toLocaleString('en-IN')}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td><strong>TOTAL VARIABLE COGS</strong></td>
                <td>Live Receptionist + 4 Verified Actions</td>
                <td><strong>₹2.45 ($0.029)</strong></td>
                <td><strong>₹7,350 ($88)</strong></td>
                <td><strong>₹73,500 ($878)</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Architecture Layers */}
      <div className="arch-layers-grid">
        <div className="arch-layer-card">
          <h4>1. Reception Clients (Multi-Surface)</h4>
          <ul>
            <li>React 18 + Vite Lobby Kiosk SPA &amp; Waiting-Room TV Queue</li>
            <li>Web Audio 16kHz PCM Capture + Crowded-Lobby RMS Noise Gate</li>
            <li>6 Regional Indian Languages (hi/ta/te/kn/mr/en-IN) + Code-Mix</li>
            <li>24 FPS Live Avatar + &lt;12ms Instant Barge-In Pause Cutoff</li>
          </ul>
        </div>
        <div className="arch-layer-card">
          <h4>2. Google Cloud Run (Nginx + FastAPI + Node Proxy)</h4>
          <ul>
            <li>Nginx TLS/WSS Ingress (`/` SPA, `/api/*` :8000, `/ws-proxy` :5001)</li>
            <li>FastAPI Python Receptionist Engine (`backend/app/main.py`)</li>
            <li>Node.js 20 SSRF-Hardened Proxy (`GCPTokenProvider`, URI exfil block)</li>
            <li>Multi-Region Vertex AI Failover (`asia-south1` &lt;-&gt; `us-central1`)</li>
          </ul>
        </div>
        <div className="arch-layer-card">
          <h4>3. Gemini Enterprise &amp; Verified Hospital APIs</h4>
          <ul>
            <li>Gemini 3.8 Live (`gemini-3.8-live`) Native Voice + Async Tool Calling</li>
            <li>Gemini Flash Fleet (`gemini-3.5-flash-lite` / `gemini-4-hydrogen`) Roster Planner</li>
            <li>Atomic Zero-Double-Booking Slot Locks + Mandatory UHID/ABHA Gate</li>
            <li>Immutable BigQuery / Firestore NABH &amp; ABDM Audit Trail</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
