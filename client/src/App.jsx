import React from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { CartProvider } from "./context/CartContext";
import { Analytics } from "@vercel/analytics/react";
import { hasAnalyticsConsent } from "./utils/cookieConsent";
import Home from "./pages/Home";
import Shop from "./pages/Shop";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import CheckoutSuccess from "./pages/CheckoutSuccess";
import CheckoutCancel from "./pages/CheckoutCancel";
import Login from "./pages/Login";
import DashboardLayout from "./pages/Dashboard/Layout";
import ProtectedRoute from "./components/ProtectedRoute";
import CookieConsent from "./components/CookieConsent";
import MaintenanceGate from "./components/MaintenanceGate";
import HolidayEffects from "./components/HolidayEffects";
import axios from "axios";
import "./index.css";
import "./animations.css";
import { installUiAnimations } from "./utils/uiAnimations";

// Global axios configuration
axios.interceptors.request.use(
  (config) => {
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    const userId = user._id || user.id;
    if (userId) {
      config.headers["x-user-id"] = userId;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

import Callback from "./pages/Callback";
import UserDashboard from "./pages/UserDashboard";
import Register from "./pages/Register";
import CompleteAccount from "./pages/CompleteAccount";
import Verify from "./pages/Verify";
import Feedback from "./pages/Feedback";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import Privacy from "./pages/Privacy";
import Refund from "./pages/Refund";
import Terms from "./pages/Terms";
import NewsletterVerify from "./pages/NewsletterVerify";
import QuoteRequest from "./pages/QuoteRequest";
import Candidature from "./pages/Candidature";
import PrivateApplication from "./pages/PrivateApplication";

function AdminAliasRedirect() {
  const { pathname, search } = useLocation();
  const rest = pathname.replace(/^\/admin\/?/, "");
  return <Navigate to={`/dashboard/${rest}${search}`} replace />;
}

function App() {
  // Analytics (Vercel Analytics) solo se l'utente ha accettato i cookie
  // di statistica: senza consenso il componente non viene montato e
  // nessuno script di tracciamento parte. La scelta si aggiorna live
  // quando cambia dal banner cookie (evento cookie-consent-changed).
  const [analyticsEnabled, setAnalyticsEnabled] = React.useState(() =>
    hasAnalyticsConsent(),
  );
  React.useEffect(() => { installUiAnimations(); }, []);
  React.useEffect(() => {
    const onChange = (e) =>
      setAnalyticsEnabled(e?.detail?.analytics === true);
    window.addEventListener("cookie-consent-changed", onChange);
    return () =>
      window.removeEventListener("cookie-consent-changed", onChange);
  }, []);
  return (
    <CartProvider>
      <Router>
        {/* Cookie/analytics dentro il gate: in manutenzione si vede
            solo la pagina intera, niente banner o sito dietro. */}
        <MaintenanceGate>
        <HolidayEffects />
        <CookieConsent />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/preventivo" element={<QuoteRequest />} />
          <Route path="/candidature" element={<Candidature />} />
          <Route path="/candidatura-privata/:id" element={<PrivateApplication />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/checkout/success" element={<CheckoutSuccess />} />
          <Route path="/checkout/cancel" element={<CheckoutCancel />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/refund" element={<Refund />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/completa-account" element={<CompleteAccount />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/feedback" element={<Feedback />} />
          <Route path="/newsletter-verify" element={<NewsletterVerify />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/admin/*" element={<ProtectedRoute><AdminAliasRedirect /></ProtectedRoute>} />
          <Route path="/callback" element={<Callback />} />
          <Route
            path="/user-dashboard"
            element={
              <ProtectedRoute>
                <UserDashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/*"
            element={
              <ProtectedRoute>
                <DashboardLayout />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {analyticsEnabled && <Analytics />}
        </MaintenanceGate>
      </Router>
    </CartProvider>
  );
}

export default App;
