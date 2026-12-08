import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { formatRupees, upiLink } from '../lib/members.js';

// A scannable UPI QR with the amount filled in. The member scans it with any UPI app.
export function UpiQr({ upiId, payee, amount, note }) {
  const [src, setSrc] = useState('');
  const link = amount > 0 ? upiLink({ upiId, payee, amount, note }) : '';

  useEffect(() => {
    let alive = true;
    if (!link) { setSrc(''); return undefined; }
    QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#1B1840', light: '#FFFFFF' } })
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; };
  }, [link]);

  if (!link) return null;
  return (
    <figure className="upi-qr">
      {src ? <img src={src} alt={`UPI QR code to pay ${formatRupees(amount)} to ${upiId}`} width="180" height="180" /> : <div className="upi-qr-wait" aria-hidden="true" />}
      <figcaption>
        <strong className="num">{formatRupees(amount)}</strong>
        <span>Scan with any UPI app · {upiId}</span>
        <span className="muted">Check the money reached your UPI app before you tap Collect.</span>
      </figcaption>
    </figure>
  );
}
