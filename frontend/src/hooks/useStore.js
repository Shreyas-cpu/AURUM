/**
 * AURUM Global Zustand Store
 * Manages real-time state across all three interfaces.
 * Socket events mutate this store; components subscribe reactively.
 * 
 * Backend: Node.js at localhost:3001
 * Falls back to MOCK_DATA if backend is unavailable.
 */
import { create } from 'zustand';
import { io } from 'socket.io-client';
import {
  MOCK_HOSPITALS,
  MOCK_AMBULANCES,
  MOCK_PATIENTS,
  MOCK_VITALS_HISTORY,
  MOCK_ROUTING_EVENTS,
} from '../data/mockData';

const API_BASE = 'http://localhost:3001/api';
const WS_BASE = 'http://localhost:3001';

export const useStore = create((set, get) => ({
  // ─── Connection State ────────────────────────────────────────────────
  isConnected: false,
  ws: null,

  // ─── Hospital State ───────────────────────────────────────────────────
  hospitals: MOCK_HOSPITALS,
  activeHospitalId: 'PUN001', // KEM Hospital from mock data
  getActiveHospital: () => get().hospitals.find(h => h.id === get().activeHospitalId),

  fetchHospitals: async () => {
    try {
      const res = await fetch(`${API_BASE}/hospitals`);
      if (res.ok) {
        const data = await res.json();
        // Backend returns simplified hospitals — map to our schema if needed
        if (data.length > 0 && data[0].id && !data[0].total_icu_beds) {
          // Backend format — enrich with mock defaults for presentation
          console.log('[AURUM] Backend hospitals loaded, enriching with UI schema');
          const enriched = data.map(h => ({
            ...h,
            address: h.address || '',
            total_icu_beds: h.beds || 10,
            avail_icu_beds: Math.max(0, (h.beds || 10) - 2),
            total_gen_beds: (h.beds || 10) * 5,
            avail_gen_beds: (h.beds || 10) * 3,
            has_ventilator: (h.ventilators || 0) > 0,
            avail_ventilators: h.ventilators || 0,
            has_trauma_centre: (h.specialties || []).includes('neurosurgery'),
            has_cath_lab: (h.specialties || []).includes('cardiac'),
            has_neurosurgery: (h.specialties || []).includes('neurosurgery'),
            has_cardiac_surgery: (h.specialties || []).includes('cardiac'),
            has_burn_unit: false,
            has_paediatrics: false,
            current_load_pct: Math.round(30 + Math.random() * 50),
            is_active: true,
            last_updated_at: new Date().toISOString(),
            specialists_on_duty: [],
          }));
          set({ hospitals: enriched });
        } else if (data && data.length > 0) {
            set({ hospitals: data });
          } else {
            console.log('AURUM Backend empty, keeping mock');
          }
        const currentHospitals = get().hospitals;
        if (currentHospitals.length > 0 && !currentHospitals.find(h => h.id === get().activeHospitalId)) {
          set({ activeHospitalId: currentHospitals[0].id });
        }
      }
    } catch (err) {
      console.log('[AURUM] Backend unavailable, using mock hospital data');
    }
  },

  updateHospitalResources: async (hospitalId, updates) => {
    // Optimistic UI update
    set(state => ({
      hospitals: state.hospitals.map(h =>
        h.id === hospitalId ? { ...h, ...updates, last_updated_at: new Date().toISOString() } : h
      ),
    }));
    // Sync to DB
    try {
      const activeHosp = get().hospitals.find(h => h.id === hospitalId);
      if(!activeHosp) return;
      const payload = {
        avail_icu_beds: updates.avail_icu_beds ?? activeHosp.avail_icu_beds,
        avail_gen_beds: updates.avail_gen_beds ?? activeHosp.avail_gen_beds,
        avail_ventilators: updates.avail_ventilators ?? activeHosp.avail_ventilators,
        current_load_pct: Math.round(((activeHosp.total_gen_beds - (updates.avail_gen_beds ?? activeHosp.avail_gen_beds)) / activeHosp.total_gen_beds) * 100) || activeHosp.current_load_pct
      };
      await fetch(`${API_BASE}/hospitals/${hospitalId}/resources`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      console.error('Failed to sync resources to backend', e);
    }
  },

  updateSpecialist: (hospitalId, specialistId, updates) => set(state => ({
    hospitals: state.hospitals.map(h =>
      h.id === hospitalId
        ? { ...h, specialists_on_duty: (h.specialists_on_duty || []).map(s => s.id === specialistId ? { ...s, ...updates } : s) }
        : h
    ),
  })),

  // ─── Ambulance State ─────────────────────────────────────────────────
  ambulances: MOCK_AMBULANCES,
  activeAmbulanceId: 'amb-001',
  setActiveAmbulanceId: (id) => set({ activeAmbulanceId: id }),

  updateAmbulanceLocation: async (ambulanceId, lat, lng, preventSync = false, metadata = {}) => {
    set(state => ({
      ambulances: state.ambulances.map(a =>
        a.id === ambulanceId
          ? { ...a, ...metadata, current_lat: lat, current_lng: lng, last_location_update: new Date().toISOString() }
          : a
      ),
    }));
    if(preventSync) return; // Sync to DB via HTTP
    try {
      if(get().isConnected) {
        // Emit via WS directly
        get().ws.emit('ambulance:location', { ambulance_id: ambulanceId, lat, lng });
      } else {
        // Fallback HTTP
        await fetch(`${API_BASE}/ambulances/${ambulanceId}/location`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat, lng })
        });
      }
    } catch(e) {
      console.warn('Failed to sync ambulance location', e);
    }
  },

  updateAmbulanceStatus: (ambulanceId, status) => set(state => ({
    ambulances: state.ambulances.map(a =>
      a.id === ambulanceId ? { ...a, status } : a
    ),
  })),

  // ─── Patient State ────────────────────────────────────────────────────
  patients: MOCK_PATIENTS,
  activePatientId: 'pat-001',
  vitalsHistory: MOCK_VITALS_HISTORY,

  getActivePatient: () => {
    const state = get();
    return state.patients.find(p => p.id === state.activePatientId);
  },

  pushVitals: (vitalsReading) => set(state => ({
    vitalsHistory: [...state.vitalsHistory.slice(-49), vitalsReading],
    patients: state.patients.map(p =>
      p.id === vitalsReading.patient_id
        ? { ...p,
            heart_rate:       vitalsReading.heart_rate,
            systolic_bp:      vitalsReading.systolic_bp,
            diastolic_bp:     vitalsReading.diastolic_bp,
            spo2:             vitalsReading.spo2,
            respiratory_rate: vitalsReading.respiratory_rate,
            temperature:      vitalsReading.temperature,
            gcs_score:        vitalsReading.gcs_score,
          }
        : p
    ),
  })),

  updatePatientRouting: (patientId, hospitalId, survivabilityScore) => set(state => ({
    patients: state.patients.map(p =>
      p.id === patientId ? { ...p, assigned_hospital_id: hospitalId, survivability_score: survivabilityScore } : p
    ),
  })),

  // ─── Routing Events ───────────────────────────────────────────────────
  routingEvents: MOCK_ROUTING_EVENTS,
  addRoutingEvent: (event) => set(state => ({
    routingEvents: [event, ...state.routingEvents],
  })),

  // ─── MCE State ────────────────────────────────────────────────────────
  mceActive: false,
  mceEventId: null,
  mcePatients: [],
  mceAssignments: [],

  triggerMCE: (eventId, patientIds, assignments) => set(state => {
    // Also update all patients matched in assignments to instantly reflect their new routes
    const updatedPatients = state.patients.map(p => {
      const match = (assignments || []).find(a => a.patient_id === p.id);
      if (match) {
        return {
          ...p,
          assigned_hospital_id: match.hospital_id,
          // Arbitrary survivability deduction based on transit
          survivability_score: p.survivability_score || Math.max(0.2, 0.95 - (match.transit_min || 0) * 0.01)
        };
      }
      return p;
    });

    return {
      mceActive: true,
      mceEventId: eventId,
      mcePatients: patientIds,
      mceAssignments: assignments || [],
      patients: updatedPatients
    };
  }),

  resolveMCE: () => set({
    mceActive: false,
    mceEventId: null,
    mcePatients: [],
    mceAssignments: [],
  }),

  // ─── UI State ────────────────────────────────────────────────────────
  notifications: [],
  addNotification: (notification) => set(state => ({
    notifications: [{ ...notification, id: Date.now(), ts: new Date().toISOString() }, ...state.notifications.slice(0, 19)],
  })),
  dismissNotification: (id) => set(state => ({
    notifications: state.notifications.filter(n => n.id !== id),
  })),

  // ─── Twist 2 State ──────────────────────────────────────────────────
  roadblocks: [],
  addRoadblock: (rb) => set(state => ({ roadblocks: [...state.roadblocks, rb] })),
  clearRoadblocks: () => set({ roadblocks: [] }),
  // ─── Real-time Engine Integration ────────────────────────────────────
  isRunningApex: false,
  lastApexResult: null,

  // ─── Live demo pipeline state ────────────────────────────────────────
  simStage: null,
  liveIncidents: [],
  diagnosis: null,
  dispatchAlert: null,
  handover: null,
  reroute: null,  // live driver/patient consent state for a proposed hospital change
  sendDecision: (party, choice) => { const ws = get().ws; if (ws) ws.emit('sim:decision', { party, choice }); },
  gate: null,   // {name, hint} while the demo waits for the presenter to press the glowing button
  sendAdvance: (name) => { const ws = get().ws; if (ws) ws.emit('sim:advance', { gate: name }); },
  dismissDispatchAlert: () => { get().sendAdvance('accept_dispatch'); set({ dispatchAlert: null }); },
  dismissHandover: () => { get().sendAdvance('accept_patient'); set({ handover: null }); },

  initStore: () => {
    // Try to fetch from backend, but don't fail if unavailable
    get().fetchHospitals();

    // Setup Socket.IO
    if (!get().ws) {
      try {
        const socket = io(WS_BASE);
        socket.on('connect', () => {
          console.log('[AURUM] 🟢 Socket.io connected');
          set({ isConnected: true, ws: socket });
        });
        socket.on('disconnect', () => {
          console.log('[AURUM] 🔴 Socket.io disconnected');
          set({ isConnected: false });
        });
        socket.on('hospital:status_update', (hospital) => {
          console.log('[AURUM] 🚨 Hospital Sync Received:', hospital);
          set(state => ({
            hospitals: state.hospitals.map(h =>
              h.id === hospital.id ? { ...h, ...hospital } : h
            )
          }));
        });
        
        // Twist 2 integrations
        socket.on('roadblock:added', (payload) => {
          console.log('[AURUM] 🚧 Dynamic Roadblock Received:', payload);
          // Add to store
          get().addRoadblock({lat: payload.lat, lng: payload.lng, radius_km: payload.radius_km});
          
          // Triggers visual map notification inside MapEmbed
          get().addNotification({
            id: `roadblock-${Date.now()}`,
            message: "MAJOR TRANSIT ARTERY COMPROMISED. Re-calculating all active fleets...",
            type: "critical"
          });
        });
        socket.on('vitals:update', (data) => {
          console.log('[AURUM] ❤️ Vitals Stream:', data);
          get().pushVitals(data.vitals);
        });
        socket.on('ambulance:location_broadcast', (data) => {
          console.log('[AURUM] 🚑 Ambulance Location Update:', data);
          // Only merge fields that were actually sent — spreading `undefined` would wipe the route line every tick
          get().updateAmbulanceLocation(data.ambulance_id, data.lat, data.lng, true, {
            ...(data.route && { route: data.route }),
            ...(data.assigned_hospital_id && { assigned_hospital_id: data.assigned_hospital_id }),
          });
        });
        socket.on('ambulance:status', (data) => {
          console.log('[AURUM] 🚑 Ambulance Status Update:', data);
          set(state => ({
            ambulances: state.ambulances.map(a =>
              a.id === data.ambulance_id
                ? { ...a, status: data.status, assigned_hospital_id: data.assigned_hospital_id ?? a.assigned_hospital_id }
                : a
            )
          }));
        });
        socket.on('routing:decision', (data) => {
          console.log('[AURUM] 🧠 APEX/NEXUS Routing Decision:', data);
          set(state => {
            const nextHospitals = data.assigned_hospital && !state.hospitals.some(h => h.id === data.assigned_hospital.id)
              ? [data.assigned_hospital, ...state.hospitals]
              : state.hospitals;
            const nextPatients = data.patient && !state.patients.some(p => p.id === data.patient.id)
              ? [{ ...data.patient, assigned_hospital_id: data.routed_to_hospital_id }, ...state.patients]
              : state.patients.map(p => p.id === data.patient_id ? { ...p, assigned_hospital_id: data.routed_to_hospital_id, survivability_score: data.survivability_score } : p);
            const nextAmbulances = data.ambulance && !state.ambulances.some(a => a.id === data.ambulance.id)
              ? [{
                  ...data.ambulance,
                  current_lat: data.ambulance.current_lat ?? data.ambulance.lat,
                  current_lng: data.ambulance.current_lng ?? data.ambulance.lng,
                  status: data.ambulance.status || 'en_route_to_scene',
                }, ...state.ambulances]
              : state.ambulances.map(a => a.id === data.ambulance?.id ? { ...a, ...data.ambulance } : a);

            return {
              hospitals: nextHospitals,
              patients: nextPatients,
              ambulances: nextAmbulances,
              activePatientId: data.patient_id || state.activePatientId,
              activeAmbulanceId: data.ambulance?.id || state.activeAmbulanceId,
              activeHospitalId: data.routed_to_hospital_id || state.activeHospitalId,
            };
          });
          get().addRoutingEvent(data);
          get().updatePatientRouting(data.patient_id, data.routed_to_hospital_id, data.survivability_score);
          get().addNotification({
            type: 'alert',
            title: 'Incoming Dispatch',
            message: `Patient ${data.patient_code || data.patient_id} routed to ${data.hospital_name || data.routed_to_hospital_id}.`,
          });
        });
        socket.on('routing:reroute', (data) => {
          console.log('[AURUM] 🔁 NEXUS Reroute:', data);
          set(state => {
            const nextHospitals = data.new_assigned_hospital && !state.hospitals.some(h => h.id === data.new_assigned_hospital.id)
              ? [data.new_assigned_hospital, ...state.hospitals]
              : state.hospitals;
            const nextPatients = state.patients.map(p =>
              p.id === data.patient_id
                ? { ...p, assigned_hospital_id: data.routed_to_hospital_id, survivability_score: data.survivability_score }
                : p
            );
            const nextAmbulances = state.ambulances.map(a =>
              a.id === data.ambulance?.id
                ? {
                    ...a,
                    ...data.ambulance,
                    current_lat: data.ambulance.current_lat ?? a.current_lat,
                    current_lng: data.ambulance.current_lng ?? a.current_lng,
                    status: 'en_route_to_hospital',
                    assigned_hospital_id: data.routed_to_hospital_id,
                  }
                : a
            );

            return {
              hospitals: nextHospitals,
              patients: nextPatients,
              ambulances: nextAmbulances,
              activeHospitalId: data.routed_to_hospital_id || state.activeHospitalId,
            };
          });
          get().addRoutingEvent({ ...data, event_type: 'reroute' });
          get().addNotification({
            type: 'alert',
            title: 'Route updated',
            message: data.reason || `Patient ${data.patient_code || data.patient_id} rerouted to ${data.hospital_name}.`,
          });
        });
        // ── Live demo pipeline events ──
        socket.on('sim:gate', (d) => set({ gate: d.name ? d : null }));
        socket.on('reroute:proposal', (d) => set({ reroute: { ...d, startedAt: Date.now(), driver: null, patient: null, result: null } }));
        socket.on('reroute:status', (d) => set(state => state.reroute ? { reroute: { ...state.reroute, driver: d.driver, patient: d.patient } } : {}));
        socket.on('reroute:result', (d) => {
          set(state => state.reroute ? { reroute: { ...state.reroute, driver: d.driver, patient: d.patient, result: d } } : {});
          setTimeout(() => set(state => state.reroute?.result?.proposal_id === d.proposal_id ? { reroute: null } : {}), 3400);
        });
        socket.on('sim:stage', (d) => set({
          simStage: d,
          ...(d.step === 1 ? { handover: null, diagnosis: null, dispatchAlert: null } : {}),
        }));
        socket.on('incident:logged', (d) => {
          set(state => ({ liveIncidents: [d, ...state.liveIncidents.filter(i => i.incident_id !== d.incident_id)] }));
          get().addNotification({ type: 'alert', title: 'Incident Logged', message: `${d.incident_id}: ${d.type} — ${d.location}` });
        });
        socket.on('ambulance:dispatch_alert', (d) => set({ dispatchAlert: d }));
        socket.on('diagnosis:update', (d) => {
          set(state => d.phase !== 'complete' ? { diagnosis: d } : {
            diagnosis: d,
            lastApexResult: {
              predicted_severity: d.predicted_severity,
              predicted_care_needs: d.predicted_care_needs,
              survivability_score: d.survivability_score,
              shap_explanation: d.shap_explanation,
            },
            patients: state.patients.map(p => p.id === d.patient_id
              ? { ...p, predicted_severity: d.predicted_severity, predicted_care_needs: d.predicted_care_needs, survivability_score: d.survivability_score }
              : p),
          });
          if (d.phase === 'complete') get().addNotification({ type: 'alert', title: 'Diagnosis complete', message: d.label });
        });
        socket.on('handover:complete', (d) => set({ handover: d }));
        socket.on('mce:triggered', (data) => {
          console.log('[AURUM] ⚡ MCE Batch Routed:', data);
          get().triggerMCE(data.event_id, data.patient_ids, data.assignments);
        });
      } catch (err) {
        console.log('[AURUM] Socket connection failed, offline mode');
      }
    }
  },

  runApexPrediction: async (vitals, forceLevel1 = false) => {
    set({ isRunningApex: true });
    try {
      const patientId = vitals.patient_id || `pat-${Date.now()}`;
      
      const apexRes = await fetch("http://localhost:8000/ml/predict", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...vitals,
          patient_id: patientId,
          age: vitals.age || 45,
          sex: vitals.sex || 'male',
          chief_complaint: vitals.chief_complaint || 'Trauma',
          mechanism_of_injury: vitals.mechanism_of_injury || 'Fall'
        })
      });

      if (!apexRes.ok) throw new Error('APEX Predict failed');
      const apexData = await apexRes.json();

      const routeRes = await fetch("http://localhost:8000/ml/route", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_id: patientId,
          patient_lat: vitals.lat || 18.5204,
          patient_lng: vitals.lng || 73.8567,
          apex_output: { ...apexData, shap_values: apexData.shap_values },
          hospitals_list: get().hospitals.filter(h => forceLevel1 ? h.has_trauma_centre : true).map(h => ({
            ...h,
            current_load_pct: h.current_load_pct || 50,
            avail_icu_beds: h.avail_icu_beds || 5,
            avail_gen_beds: h.avail_gen_beds || 20,
            avail_ventilators: h.avail_ventilators || 3
          }))
        })
      });

      if (!routeRes.ok) throw new Error('NEXUS Route failed');
      const routeData = await routeRes.json();

      const recommended = routeData.recommended_hospital || {};

      set({
        isRunningApex: false,
        lastApexResult: {
          predicted_severity: apexData.predicted_severity,
          predicted_care_needs: {
            icu: apexData.needs_icu,
            ventilator: apexData.needs_ventilator,
            specialist: apexData.specialist_required,
            cath_lab: false,
          },
          survivability_score: apexData.survivability_score,
          target_hospital: recommended.hospital_name,
          hospital_id: recommended.hospital_id,
          shap_explanation: apexData.shap_values,
        }
      });
      return;
    } catch (err) {
      console.log('[AURUM] Backend APEX unavailable, running local simulation', err);
      // Fallback: local simulation
      setTimeout(() => {
        const srs = Math.min(0.99, Math.max(0.1,
          0.95
          - (vitals.gcs_score < 12 ? 0.2 : 0)
          - (vitals.systolic_bp < 90 ? 0.15 : 0)
          - (vitals.spo2 < 95 ? 0.1 : 0)
        ));
        set({
          isRunningApex: false,
          lastApexResult: {
            predicted_severity: vitals.gcs_score < 9 ? 5 : vitals.gcs_score < 12 ? 4 : vitals.systolic_bp < 90 ? 3 : 2,
            predicted_care_needs: {
              icu:        vitals.gcs_score < 12 || vitals.systolic_bp < 90,
              ventilator: vitals.spo2 < 92 || vitals.gcs_score < 9,
              specialist: vitals.gcs_score < 9 ? 'neurosurgeon' : 'trauma_surgeon',
              cath_lab:   false,
            },
            survivability_score: parseFloat(srs.toFixed(2)),
            shap_explanation: {
              gcs_score:           0.30,
              systolic_bp:         0.24,
              spo2:                0.18,
              heart_rate:          0.12,
              age:                 0.08,
              mechanism_of_injury: 0.05,
              respiratory_rate:    0.03,
            },
          },
        });
      }, 850);
    }
  },
}));




