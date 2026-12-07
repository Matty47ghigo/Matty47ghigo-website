// Link esterni configurabili.
// Per usare un link diverso (es. la dashboard di uno specifico account Stripe)
// imposta VITE_STRIPE_DASHBOARD_URL nel file client/.env, senza modificare il codice.
export const STRIPE_DASHBOARD_URL =
  import.meta.env.VITE_STRIPE_DASHBOARD_URL || "https://dashboard.stripe.com";
