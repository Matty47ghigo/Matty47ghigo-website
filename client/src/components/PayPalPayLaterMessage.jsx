import React, { useEffect, useRef } from 'react';

// Client ID pubblico PayPal (già usato dal checkout): non è un secret.
const PAYPAL_CLIENT_ID =
  'BAAaYtiO2jkaYrWjnmbyxaCnKQLn4yQzRzjVhFOe3NlWVqrz0e8j8nQP2O8iVIqlYrLQXaatL6ZzSCiVto';

let sdkPromise = null;

function loadMessagesSdk() {
  if (window.paypal?.Messages) return Promise.resolve(window.paypal);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src =
      `https://www.paypal.com/sdk/js?client-id=${PAYPAL_CLIENT_ID}` +
      '&currency=EUR&locale=it_IT&components=messages';
    script.async = true;
    script.onload = () => resolve(window.paypal);
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return sdkPromise;
}

// Banner "Paga a rate" PayPal (Pay Later messaging, layout text, logo inline).
// amount: prezzo prodotto o totale carrello in EUR; placement: product|cart|checkout.
export default function PayPalPayLaterMessage({ amount, placement = 'product', style }) {
  const ref = useRef(null);
  const value = Number(amount);

  useEffect(() => {
    if (!ref.current || !Number.isFinite(value) || value < 30) return undefined;
    let cancelled = false;
    loadMessagesSdk()
      .then((paypal) => {
        if (cancelled || !ref.current || !paypal?.Messages) return;
        ref.current.innerHTML = '';
        paypal
          .Messages({
            amount: value,
            currency: 'EUR',
            placement,
            style: { layout: 'text', logo: { type: 'inline' }, text: { color: 'white', size: 12 } },
          })
          .render(ref.current)
          .catch(() => {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [value, placement]);

  if (!Number.isFinite(value) || value < 30) return null;
  return (
    <div
      ref={ref}
      data-pp-message
      data-pp-style-layout="text"
      data-pp-style-logo-type="inline"
      data-pp-amount={value}
      data-pp-placement={placement}
      style={{ minHeight: '1.25rem', margin: '0.5rem 0', ...style }}
    />
  );
}
