export function startGoogleLogin(returnTo = "") {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error("Login Google non configurato: manca VITE_GOOGLE_CLIENT_ID.");
  }
  const redirectUri = `${window.location.origin}/callback`;
  localStorage.setItem("auth_provider", "google");
  if (returnTo) localStorage.setItem("auth_return_to", returnTo);
  else localStorage.removeItem("auth_return_to");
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

const callbackUri = () => `${window.location.origin}/callback`;
function begin(provider, returnTo="") {
  localStorage.setItem("auth_provider", provider);
  if (returnTo) localStorage.setItem("auth_return_to", returnTo);
  else localStorage.removeItem("auth_return_to");
}
export function startGitHubLogin(returnTo="") {
  const clientId = import.meta.env.VITE_GITHUB_CLIENT_ID || "Ov23liaNFwaY3610bNBP";
  begin("github", returnTo);
  const q=new URLSearchParams({client_id:clientId,scope:"read:user user:email",redirect_uri:callbackUri(),state:"github"});
  window.location.href=`https://github.com/login/oauth/authorize?${q}`;
}
export function startDiscordLogin(returnTo="") {
  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID || "1468322361093914882";
  begin("discord", returnTo);
  const q=new URLSearchParams({client_id:clientId,response_type:"code",redirect_uri:callbackUri(),scope:"identify email",state:"discord"});
  window.location.href=`https://discord.com/oauth2/authorize?${q}`;
}
export function openTelegramLogin(onError) {
  const botId = import.meta.env.VITE_TELEGRAM_BOT_ID || "8163306414";
  const url=`https://oauth.telegram.org/auth?bot_id=${botId}&origin=${encodeURIComponent(window.location.origin)}&embed=0&request_access=write`;
  const popup=window.open(url,"telegram_login","width=360,height=520,status=0");
  if(!popup){ onError?.("Popup Telegram bloccato: consenti i popup o riprova."); }
}
