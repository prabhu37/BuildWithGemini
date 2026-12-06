import React, { useState } from 'react';
import { ArrowRight, Phone, User, UserCog } from 'lucide-react';
import { api } from '../api/client';
import type { AdminLoginResponse, PatientLoginResponse, PortalRole } from '../types';

interface LoginPortalProps {
  hospitalName: string;
  initialRole?: PortalRole;
  onPatientAuthenticated: (res: PatientLoginResponse) => void;
  onAdminAuthenticated: (res: AdminLoginResponse) => void;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  hospitalName,
  initialRole = 'patient',
  onPatientAuthenticated,
  onAdminAuthenticated,
}) => {
  const [role, setRole] = useState<PortalRole>(initialRole);
  const [mobile, setMobile] = useState('');
  const [fullName, setFullName] = useState('');
  const [staffName, setStaffName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRoleSwitch = (next: PortalRole) => {
    setRole(next);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const digits = mobile.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setError('Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.');
      return;
    }

    const enteredName = (role === 'patient' ? fullName : staffName).trim();
    if (!enteredName) {
      setError(
        role === 'patient'
          ? 'Please enter your full name to continue.'
          : 'Please enter your staff name to continue.'
      );
      return;
    }

    setLoading(true);
    try {
      if (role === 'patient') {
        const res = await api.patientLogin({
          mobile_number: digits,
          full_name: enteredName,
        });
        onPatientAuthenticated(res);
      } else {
        const res = await api.adminLogin({
          mobile_number: digits,
          staff_name: enteredName,
        });
        onAdminAuthenticated(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please check backend connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      {/* Clean Top Hospital Brand Bar */}
      <header className="login-topbar">
        <div className="brand-lockup">
          <div className="brand-cross-badge" aria-hidden="true">
            <span>+</span>
          </div>
          <div>
            <div className="brand-hospital">{hospitalName}</div>
            <div className="brand-tagline">
              <strong>Aarogya Desk AI</strong> &nbsp;|&nbsp; Smart Reception. Better Care.
            </div>
          </div>
        </div>
      </header>

      <main className="login-centered-main">
        {/* Centered Mobile-Number & Name Login Card */}
        <section className="login-form-card centered" aria-label="Portal Sign In">
          <div className="portal-toggle" role="tablist" aria-label="Select Portal">
            <button
              type="button"
              role="tab"
              aria-selected={role === 'patient'}
              className={`portal-toggle-btn ${role === 'patient' ? 'active' : ''}`}
              onClick={() => handleRoleSwitch('patient')}
            >
              <User size={16} />
              <span>Patient Portal</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={role === 'admin'}
              className={`portal-toggle-btn ${role === 'admin' ? 'active' : ''}`}
              onClick={() => handleRoleSwitch('admin')}
            >
              <UserCog size={16} />
              <span>Admin Portal</span>
            </button>
          </div>

          <div className="login-card-intro">
            <h2>{role === 'patient' ? 'Patient Mobile Login' : 'Hospital Admin Login'}</h2>
            <p>
              {role === 'patient'
                ? 'Enter your mobile number and full name to verify your HMIS record and start voice reception.'
                : 'Enter your staff mobile number and name to open Reception Operations.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            <div className="form-field">
              <label htmlFor="portal-mobile-input">
                Mobile Number <span className="required-star" aria-hidden="true">*</span>
              </label>
              <div className="mobile-input-wrap">
                <span className="country-code">+91</span>
                <Phone size={15} className="input-lead-icon" aria-hidden="true" />
                <input
                  id="portal-mobile-input"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  placeholder="Enter 10-digit mobile number"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  required
                />
              </div>
            </div>

            {role === 'patient' ? (
              <div className="form-field">
                <label htmlFor="patient-name-input">
                  Full Name <span className="required-star" aria-hidden="true">*</span>
                </label>
                <input
                  id="patient-name-input"
                  type="text"
                  autoComplete="name"
                  placeholder="Enter your full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div className="form-field">
                <label htmlFor="admin-staff-input">
                  Staff Name <span className="required-star" aria-hidden="true">*</span>
                </label>
                <input
                  id="admin-staff-input"
                  type="text"
                  autoComplete="name"
                  placeholder="Enter your name"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  required
                />
              </div>
            )}

            {error && (
              <div className="form-error-banner" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="btn-login-primary" disabled={loading}>
              {loading
                ? 'Verifying...'
                : role === 'patient'
                ? 'Continue to Language Selection'
                : 'Open Hospital Admin Dashboard'}
              <ArrowRight size={17} />
            </button>
          </form>
        </section>
      </main>
    </div>
  );
};
