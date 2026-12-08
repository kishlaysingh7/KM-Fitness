import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './lib/api.js';
import { addDays, addMonths, todayISO } from './lib/dates.js';
import { DEFAULT_SETTINGS } from './lib/defaults.js';

const StoreContext = createContext(null);

// Replaces a member with the same ID, or adds it at the end.
function upsert(list, member) {
  return list.some((m) => m.member_id === member.member_id)
    ? list.map((m) => (m.member_id === member.member_id ? member : m))
    : [...list, member];
}

// Adds payments that are not already in the list, newest first.
function mergePayments(list, incoming) {
  const seen = new Set(list.map((p) => `${p.id}|${p.at}`));
  const fresh = incoming.filter((p) => !seen.has(`${p.id}|${p.at}`));
  return [...list, ...fresh].sort((a, b) => b.at.localeCompare(a.at));
}

export function useToday() {
  const [today, setToday] = useState(() => todayISO());
  useEffect(() => {
    const t = setInterval(() => setToday(todayISO()), 60000);
    return () => clearInterval(t);
  }, []);
  return today;
}

// The server is the source of truth. Every change is sent first, and the state is
// updated with what the server returns, so the screens never show unsaved data.
export function StoreProvider({ children }) {
  const [data, setData] = useState({
    loaded: false, error: '', members: [], payments: [], paymentsFrom: '', settings: DEFAULT_SETTINGS, isSample: false,
  });

  const reload = useCallback(async () => {
    try {
      const boot = await api('GET', '/bootstrap');
      setData({
        loaded: true, error: '', members: boot.members, payments: boot.payments, paymentsFrom: boot.paymentsFrom,
        settings: boot.settings, isSample: boot.isSample,
      });
    } catch (err) {
      setData((d) => ({ ...d, loaded: true, error: err.message }));
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const saveMember = useCallback(async (form, existingId) => {
    const payload = {
      name: form.name,
      phone: form.phone,
      plan: form.plan,
      fee: form.fee,
      start_date: form.start_date,
      expiry_date: form.expiry_date,
      whatsapp_consent: form.whatsapp_consent,
      source: form.source,
    };
    if (!existingId) {
      payload.joining_fee = form.joining_fee;
      payload.discount = form.discount;
    }
    const res = existingId
      ? await api('PATCH', `/members/${existingId}`, payload)
      : await api('POST', '/members', payload);
    setData((d) => ({ ...d, members: upsert(d.members, res.member) }));
    return { member: res.member, updated: Boolean(res.updated) };
  }, []);

  const deleteMember = useCallback(async (id) => {
    await api('DELETE', `/members/${id}`);
    setData((d) => ({ ...d, members: d.members.filter((m) => m.member_id !== id) }));
  }, []);

  const recordPayment = useCallback(async ({ memberId, amount, mode, ref, discount }) => {
    const res = await api('POST', `/members/${memberId}/payments`, { amount, mode, ref, discount });
    setData((d) => ({ ...d, members: upsert(d.members, res.member), payments: [res.receipt, ...d.payments] }));
    return res.receipt;
  }, []);

  // Owner only. Marks the payment void and puts the member back as they were before it.
  const voidPayment = useCallback(async (seq, reason) => {
    const res = await api('POST', `/payments/${seq}/void`, { reason });
    setData((d) => ({
      ...d,
      members: res.member ? upsert(d.members, res.member) : d.members,
      payments: d.payments.map((p) => (p.seq === seq ? res.payment : p)),
    }));
    return res.payment;
  }, []);

  const markReminder = useCallback(async (memberId) => {
    const res = await api('POST', `/members/${memberId}/reminder`);
    setData((d) => ({ ...d, members: upsert(d.members, res.member) }));
    return res.member;
  }, []);

  const setConsent = useCallback(async (memberId, yes) => {
    const res = await api('POST', `/members/${memberId}/consent`, { consent: yes });
    setData((d) => ({ ...d, members: upsert(d.members, res.member) }));
  }, []);

  const importMembers = useCallback(async (rows) => {
    const result = await api('POST', '/members/import', { rows });
    await reload();
    return result;
  }, [reload]);

  const loadSample = useCallback(async () => {
    await api('POST', '/admin/sample');
    await reload();
  }, [reload]);

  const clearAll = useCallback(async () => {
    await api('POST', '/admin/clear');
    await reload();
  }, [reload]);

  const updateSettings = useCallback(async (patch) => {
    const res = await api('PUT', '/settings', patch);
    setData((d) => ({ ...d, settings: res.settings }));
    return res.settings;
  }, []);

  // Loads the month before the earliest payment shown. Returns how many payments it found.
  const loadOlderPayments = useCallback(async () => {
    if (!data.paymentsFrom) return 0;
    const from = addMonths(data.paymentsFrom, -1);
    const to = addDays(data.paymentsFrom, -1);
    const res = await api('GET', `/payments?from=${from}&to=${to}`);
    setData((d) => ({ ...d, payments: mergePayments(d.payments, res.payments), paymentsFrom: from }));
    return res.payments.length;
  }, [data.paymentsFrom]);

  const value = useMemo(() => ({
    members: data.members,
    payments: data.payments,
    paymentsFrom: data.paymentsFrom,
    settings: data.settings,
    meta: { isSample: data.isSample },
    loaded: data.loaded,
    loadError: data.error,
    reload,
    loadOlderPayments,
    saveMember, deleteMember, recordPayment, voidPayment, markReminder, setConsent,
    importMembers, loadSample, clearAll, updateSettings,
  }), [data, reload, loadOlderPayments, saveMember, deleteMember, recordPayment, voidPayment, markReminder, setConsent,
    importMembers, loadSample, clearAll, updateSettings]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  return useContext(StoreContext);
}
