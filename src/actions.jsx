import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { formatDate } from './lib/dates.js';
import { fillTemplate, hasConsent, whatsappLink } from './lib/members.js';
import { useStore } from './store.jsx';
import { MemberSheet } from './components/MemberSheet.jsx';
import { PaymentSheet } from './components/PaymentSheet.jsx';
import { Toasts } from './components/ui.jsx';

const ActionsContext = createContext(null);

export function reminderMessage(settings, member) {
  return fillTemplate(settings.reminderTemplate, {
    name: member.name,
    expiry_date: formatDate(member.expiry_date),
    gym: settings.gymName,
    fee: member.fee,
    plan: member.plan,
  });
}

export function ActionsProvider({ children }) {
  const store = useStore();
  const [memberSheet, setMemberSheet] = useState({ open: false, member: null });
  const [paySheet, setPaySheet] = useState({ open: false, memberId: '' });
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((text, tone = 'info') => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => dismiss(id), tone === 'bad' ? 8000 : 4500);
  }, [dismiss]);

  const remind = useCallback(async (member) => {
    if (!hasConsent(member)) {
      toast(`${member.name} has not agreed to WhatsApp messages. Record their consent first.`, 'bad');
      return;
    }
    // Opened before the first await so the browser allows the new tab.
    window.open(whatsappLink(member.phone, reminderMessage(store.settings, member)), '_blank', 'noopener');
    try {
      await store.markReminder(member.member_id);
      toast(`WhatsApp opened for ${member.name}. Marked as reminded today.`, 'good');
    } catch (err) {
      toast(`WhatsApp opened, but the reminder was not saved: ${err.message}`, 'bad');
    }
  }, [store, toast]);

  const value = useMemo(() => ({
    toast,
    remind,
    openMember: (member = null) => setMemberSheet({ open: true, member }),
    openPayment: (memberId = '') => setPaySheet({ open: true, memberId }),
  }), [toast, remind]);

  return (
    <ActionsContext.Provider value={value}>
      {children}
      <MemberSheet open={memberSheet.open} member={memberSheet.member} toast={toast}
        onClose={() => setMemberSheet((s) => ({ ...s, open: false }))} />
      <PaymentSheet open={paySheet.open} memberId={paySheet.memberId} toast={toast}
        onClose={() => setPaySheet((s) => ({ ...s, open: false }))} />
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </ActionsContext.Provider>
  );
}

export function useActions() {
  return useContext(ActionsContext);
}
