import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api/client';
import { AdminPortal } from './components/AdminPortal';
import { LanguageSelectScreen } from './components/LanguageSelectScreen';
import { LoginPortal } from './components/LoginPortal';
import { PatientPortal } from './components/PatientPortal';
import type {
  AdminLoginResponse,
  AdminOverviewResponse,
  AdminPatientRecord,
  DoctorWithSlots,
  KioskConfig,
  LanguageCode,
  PatientLoginResponse,
  PortalRole,
} from './types';

type AppScreen =
  | { view: 'login'; defaultRole: PortalRole }
  | { view: 'patient-language'; session: PatientLoginResponse }
  | { view: 'patient-reception'; session: PatientLoginResponse }
  | { view: 'admin-portal'; admin: AdminLoginResponse };

export function App() {
  const [screen, setScreen] = useState<AppScreen>({ view: 'login', defaultRole: 'patient' });
  const [config, setConfig] = useState<KioskConfig | null>(null);
  const [language, setLanguage] = useState<LanguageCode>('ta-IN');
  const [doctors, setDoctors] = useState<DoctorWithSlots[]>([]);
  const [adminOverview, setAdminOverview] = useState<AdminOverviewResponse | null>(null);
  const [adminPatients, setAdminPatients] = useState<AdminPatientRecord[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4200);
  }, []);

  const refreshSharedData = useCallback(async () => {
    try {
      const [docsRes, overviewRes, patientsRes] = await Promise.all([
        api.getDoctors(),
        api.getAdminOverview(),
        api.getAdminPatients(),
      ]);
      setDoctors(docsRes.doctors);
      setAdminOverview(overviewRes);
      setAdminPatients(patientsRes.patients);
    } catch {
      // Backend may be starting up
    }
  }, []);

  // Load config, initial authoritative data & subscribe to real-time SSE stream
  useEffect(() => {
    api
      .getConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => showToast('Connecting to Aarogya Desk AI backend…'));

    void refreshSharedData();

    const unsubscribe = api.subscribeRealtimeEvents(() => {
      void refreshSharedData();
    });

    return () => {
      unsubscribe();
    };
  }, [refreshSharedData, showToast]);

  const handlePatientAuthenticated = (res: PatientLoginResponse) => {
    setLanguage(res.patient.preferred_language || 'en-IN');
    setScreen({ view: 'patient-language', session: res });
    void refreshSharedData();
    showToast(
      res.is_returning
        ? `Welcome back, ${res.patient.full_name} (${res.patient.patient_id})!`
        : `Registered new UHID ${res.patient.patient_id} for ${res.patient.full_name}.`
    );
  };

  const handleAdminAuthenticated = (res: AdminLoginResponse) => {
    setScreen({ view: 'admin-portal', admin: res });
    void refreshSharedData();
    showToast(`Signed in to Hospital Operations (${res.staff_name}).`);
  };

  const hospitalName = config?.hospital_name || 'City Multi-Specialty Hospital';

  return (
    <div className="app-root">
      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {screen.view === 'login' && (
        <LoginPortal
          hospitalName={hospitalName}
          initialRole={screen.defaultRole}
          onPatientAuthenticated={handlePatientAuthenticated}
          onAdminAuthenticated={handleAdminAuthenticated}
        />
      )}

      {screen.view === 'patient-language' && (
        <LanguageSelectScreen
          hospitalName={hospitalName}
          patient={screen.session.patient}
          selectedLanguage={language}
          onSelectLanguage={setLanguage}
          onContinue={() => setScreen({ view: 'patient-reception', session: screen.session })}
          onBack={() => setScreen({ view: 'login', defaultRole: 'patient' })}
        />
      )}

      {screen.view === 'patient-reception' && (
        <PatientPortal
          config={config}
          patient={screen.session.patient}
          sessionId={screen.session.session_id}
          initialSessionState={screen.session.session_state}
          language={language}
          onLanguageChange={setLanguage}
          onRefreshData={refreshSharedData}
          onLogout={() => setScreen({ view: 'login', defaultRole: 'patient' })}
          onToast={showToast}
        />
      )}

      {screen.view === 'admin-portal' && (
        <AdminPortal
          hospitalName={hospitalName}
          admin={screen.admin}
          overview={adminOverview}
          doctors={doctors}
          patients={adminPatients}
          onRefreshAll={refreshSharedData}
          onLogout={() => setScreen({ view: 'login', defaultRole: 'admin' })}
          onToast={showToast}
        />
      )}
    </div>
  );
}

export default App;
