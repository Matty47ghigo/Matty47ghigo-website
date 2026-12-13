export function startGoogleLogin(returnTo = "") {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error("Login Google non configurato: manca VITE_GOOGLE_CLIENT_ID.");
  }
  const redirectUri = `${window.location.origin}/callback`;
  localStorage.setItem("auth_provider", "google");
  if (returnTo) localStorage.setItem("google_return_to", returnTo);
  else localStorage.removeItem("google_return_to");
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: "google",
    prompt: "select_account",
  });
  window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}
