import { addDays, addMonths, todayISO } from './dates.js';
import { DEFAULT_PLANS } from './members.js';

export const DEFAULT_SETTINGS = {
  gymName: 'KM Fitness',
  ownerPhone: '',
  ownerEmail: '',
  plans: DEFAULT_PLANS,
  remindDays: [3, 0],
  reminderTemplate:
    'Namaste {{name}}, aapki gym membership {{expiry_date}} ko khatam ho rahi hai. Renew karne ke liye gym par aayein ya hamse sampark karein. Dhanyavaad! - {{gym}}',
  joiningFee: 0,
  maxStaffDiscount: 0,
  upiId: '',
  receiptPrefix: 'RCP',
  legalName: '',
  address: '',
  gstin: '',
  gstRate: 0,
  ownerIdleMinutes: 15,
};

// Synthetic test members built around today, with fake numbers (919000000001...).
export function sampleMembers(today = todayISO()) {
  const row = (i, name, plan, months, fee, expiryOffset, status, consent = 'Yes', source = 'Walk-in') => {
    const expiry = addDays(today, expiryOffset);
    const start = addMonths(expiry, -months);
    const paid = status === 'Paid';
    return {
      member_id: 'GYM-' + String(100000 + i * 137).slice(-6),
      name,
      phone: '9190000000' + String(i).padStart(2, '0'),
      plan,
      plan_months: months,
      fee,
      start_date: start,
      expiry_date: expiry,
      payment_status: status,
      cycle_paid: paid ? fee : 0,
      cycle_charge: fee,
      cycle_discount: 0,
      last_payment_date: paid ? start : '',
      last_reminder_date: '',
      last_payment_ref: paid ? 'manual-seed-' + i : '',
      whatsapp_consent: consent,
      source,
    };
  };
  return [
    row(1, 'Rohit Kumar', 'Monthly', 1, 1200, 0, 'Paid'),
    row(2, 'Neha Singh', 'Quarterly', 3, 3000, 2, 'Paid', 'Yes', 'Instagram'),
    row(3, 'Amit Verma', 'Monthly', 1, 1200, -32, 'Pending', 'Yes', 'Referral'),
    row(4, 'Sanjay Yadav', 'Monthly', 1, 1200, 3, 'Pending'),
    row(5, 'Pooja Sharma', 'Yearly', 12, 10000, 95, 'Paid', 'Yes', 'Google'),
    row(6, 'Faisal Khan', 'Monthly', 1, 1200, -9, 'Paid', 'Yes', 'Referral'),
    row(7, 'Meena Joshi', 'Half-yearly', 6, 5500, 3, 'Paid', 'No', 'Instagram'),
    row(8, 'Kiran Patil', 'Quarterly', 3, 3000, 70, 'Pending', 'Yes', 'Instagram'),
    row(9, 'Arjun Mehta', 'Monthly', 1, 1200, 18, 'Paid', 'Yes', 'Referral'),
    row(10, 'Divya Nair', 'Yearly', 12, 10000, 325, 'Paid'),
  ];
}
