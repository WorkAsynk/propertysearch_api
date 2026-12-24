const qrcode = require('qrcode-generator');

// A UPI deep link ("upi://pay?...") rendered as a QR code - any UPI app can
// scan it to pre-fill the payee, amount and a reference note. No external
// QR service involved: the image is generated in-process from the pinned
// qrcode-generator package and returned as a data URL ready for an <img src>.
function upiQrDataUrl({ upiId, payeeName, amountInr, note }) {
  if (!upiId) return null;
  const params = new URLSearchParams({
    pa: upiId,
    pn: String(payeeName || 'A R Buildwel').slice(0, 60),
    am: Number(amountInr).toFixed(2),
    cu: 'INR',
    tn: String(note || '').slice(0, 60),
  });
  const uri = `upi://pay?${params.toString()}`;
  const qr = qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  return { uri, dataUrl: qr.createDataURL(6, 4) };
}

module.exports = { upiQrDataUrl };
