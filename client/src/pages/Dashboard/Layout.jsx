import React, { useEffect, useState } from "react";
import {
  Routes,
  Route,
  Link,
  useNavigate,
  useLocation,
  Navigate,
} from "react-router-dom";
import {
  LayoutDashboard,
  User,
  CreditCard,
  ShoppingCart,
  LifeBuoy,
  LogOut,
  Menu,
  X,
  Bell,
  BarChart3,
  ShieldAlert,
  Wrench,
  Tag,
  Mail,
  Package,
  RefreshCw,
  Download,
  ShieldCheck,
  FileText,
  Briefcase,
  PartyPopper,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

// Dashboard Sub-pages
import DashboardHome from "./Home";
import Profile from "./Profile";
import Payments from "./Payments";
import Orders from "./Orders";
import Support from "./Support";
import Downloads from "./Downloads";
import Users from "./Users"; // Only for admin
import Messages from "./Messages"; // Only for admin
import AdminStats from "./AdminStats";
import AdminCoupons from "./AdminCoupons"; // Only for admin
import AdminOrders from "./AdminOrders"; // Only for admin
import AdminDangerZone from "./AdminDangerZone";
import NewsletterAdmin from "./NewsletterAdmin";
import AdminProducts from "./AdminProducts";
import AdminSync from "./AdminSync";
import AdminDownloads from "./AdminDownloads";
import AdminRoles from "./AdminRoles";
import AdminMaintenance from "./AdminMaintenance";
import AdminQuotes from "./AdminQuotes";
import AdminJobs from "./AdminJobs";
import AdminHolidays from "./AdminHolidays";
import TeamMedia from "./TeamMedia";
import api from "../../utils/api";

const DashboardLayout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isSidebarOpen, setSidebarOpen] = useState(true);
  const [isMobileNavOpen, setMobileNavOpen] = useState(false);
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem("user") || "{}"));
  const [newQuotes, setNewQuotes] = useState(0);
  const [newJobs, setNewJobs] = useState(0);
  const permissions = user.permissions || [];
  const isOwner = !!user.isAdmin;
  const can = (perm) => isOwner || permissions.includes(perm);

  // Permessi aggiornati dal server: se Mattia assegna/cambia un
  // ruolo, il menu si aggiorna ricaricando la dashboard.
  useEffect(() => {
    api.get("/api/auth/me")
      .then((res) => {
        if (res.data?.user) {
          localStorage.setItem("user", JSON.stringify(res.data.user));
          setUser(res.data.user);
        }
      })
      .catch(() => {});
  }, []);

  // Badge notifiche preventivi: numero di richieste Nuovo.
  // Si aggiorna all'apertura dashboard, quando Mattia legge/risponde
  // (evento quotes-updated) e ogni minuto.
  const canSeeQuotes = can("quotes.view");
  useEffect(() => {
    if (!canSeeQuotes) return undefined;
    const loadNewQuotes = () => {
      api.get("/api/admin/quotes/unread-count")
        .then((res) => setNewQuotes(res.data?.newCount || 0))
        .catch(() => {});
    };
    loadNewQuotes();
    const timer = setInterval(loadNewQuotes, 60000);
    window.addEventListener("quotes-updated", loadNewQuotes);
    return () => {
      clearInterval(timer);
      window.removeEventListener("quotes-updated", loadNewQuotes);
    };
  }, [canSeeQuotes]);


  // Badge notifiche candidature: numero di candidature Nuova.
  const canSeeJobs = can("jobs.view");
  useEffect(() => {
    if (!canSeeJobs) return undefined;
    const loadNewJobs = () => {
      api.get("/api/admin/jobs/unread-count")
        .then((res) => setNewJobs(res.data?.newCount || 0))
        .catch(() => {});
    };
    loadNewJobs();
    const timer = setInterval(loadNewJobs, 60000);
    window.addEventListener("jobs-updated", loadNewJobs);
    return () => {
      clearInterval(timer);
      window.removeEventListener("jobs-updated", loadNewJobs);
    };
  }, [canSeeJobs]);

  // On mobile the drawer always shows the full navigation labels
  const showLabels = isSidebarOpen || isMobileNavOpen;

  // Close the mobile drawer whenever the user lands on a new page
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  // Prevent the page behind the mobile drawer from scrolling
  useEffect(() => {
    document.body.style.overflow = isMobileNavOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [isMobileNavOpen]);

  const handleLogout = () => {
    localStorage.removeItem("user");
    navigate("/login");
  };

  const navItems = [
    { name: "Home", path: "/dashboard", icon: LayoutDashboard },
    { name: "Profilo", path: "/dashboard/profile", icon: User },
    { name: "Sicurezza / 2FA", path: "/dashboard/security", icon: ShieldCheck },
    { name: "Pagamenti", path: "/dashboard/payments", icon: CreditCard },
    { name: "Assistenza", path: "/dashboard/support", icon: LifeBuoy },
  ];

  // Cliente (anche personale): i suoi ordini e la sua Area Download.
  // Il proprietario non li vede: per lui c'e' Area Download Utenti.
  if (!isOwner) {
    navItems.splice(
      3,
      0,
      { name: "Ordini", path: "/dashboard/orders", icon: ShoppingCart },
      { name: "Download", path: "/dashboard/downloads", icon: Download },
    );
  }

  // Sezioni staff: solo quelle permesse dal ruolo (proprietario: tutte).
  const staffItems = [
    { name: "Preventivi", path: "/dashboard/quotes", icon: FileText, perm: "quotes.view", badge: newQuotes },
    { name: "Candidature", path: "/dashboard/jobs", icon: Briefcase, perm: "jobs.view", badge: newJobs },
    { name: "Team Media", path: "/dashboard/team-media", icon: Mail, perm: "teammedia.use" },
    { name: "Ordini Shop", path: "/dashboard/admin-orders", icon: ShoppingCart, perm: "orders.view" },
    { name: "Prodotti", path: "/dashboard/admin-products", icon: Package, perm: "products.view" },
    { name: "Coupon", path: "/dashboard/coupons", icon: Tag, perm: "coupons.view" },
    { name: "Festività", path: "/dashboard/holidays", icon: PartyPopper, perm: "coupons.view" },
    { name: "Analytics", path: "/dashboard/stats", icon: BarChart3, perm: "analytics.view" },
    { name: "Utenti", path: "/dashboard/users", icon: User, perm: "users.view" },
    { name: "Area Download Utenti", path: "/dashboard/admin-downloads", icon: Download, perm: "downloads.view" },
    { name: "Newsletter", path: "/dashboard/newsletter", icon: Mail, perm: "newsletter.view" },
    { name: "Manutenzione", path: "/dashboard/admin-maintenance", icon: Wrench, perm: "maintenance.manage" },
  ];
  for (const item of staffItems) {
    if (can(item.perm)) navItems.push({ ...item, adminOnly: true });
  }
  if (isOwner) {
    navItems.push(
      { name: "Ruoli e personale", path: "/dashboard/admin-roles", icon: ShieldCheck, adminOnly: true },
      { name: "Sincronizza tutto", path: "/dashboard/admin-sync", icon: RefreshCw, adminOnly: true },
      { name: "Danger Zone", path: "/dashboard/admin-danger", icon: ShieldAlert, adminOnly: true },
    );
  }

  return (
    <div className="dashboard-layout">
      {/* Mobile drawer backdrop */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="sidebar-overlay"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Sidebar */}
      <motion.aside
        initial={false}
        animate={{ width: isSidebarOpen ? "260px" : "80px" }}
        className={`sidebar ${isMobileNavOpen ? "is-open" : ""}`}
        style={{ transition: "width 0.3s cubic-bezier(0.22, 1, 0.36, 1)" }}
      >
        <div className="sidebar-header">
          {showLabels && (
            <h1
              style={{
                fontSize: "1.25rem",
                fontWeight: 900,
                letterSpacing: "-0.05em",
                color: "white",
              }}
            >
              Matty47ghigo
            </h1>
          )}
          <button
            onClick={() => setSidebarOpen(!isSidebarOpen)}
            className="sidebar-collapse"
            aria-label={
              isSidebarOpen ? "Comprimi menu laterale" : "Espandi menu laterale"
            }
            style={{
              background: "none",
              border: "none",
              color: "white",
              cursor: "pointer",
              padding: "0.5rem",
              display: "flex",
              alignItems: "center",
              opacity: 0.5,
            }}
          >
            {isSidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="sidebar-mobile-close"
            aria-label="Chiudi menu"
          >
            <X size={22} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setMobileNavOpen(false)}
                className={`sidebar-btn ${isActive ? "sidebar-btn-active" : ""}`}
              >
                <Icon size={20} />
                {showLabels && <span>{item.name}</span>}
                {item.badge > 0 && (
                  <span
                    aria-label={`${item.badge} nuove notifiche ${item.name}`}
                    style={{
                      marginLeft: "auto",
                      background: "#ef4444",
                      color: "white",
                      fontSize: "11px",
                      minWidth: "22px",
                      height: "22px",
                      padding: "0 6px",
                      borderRadius: "100px",
                      fontWeight: 800,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {item.badge}
                  </span>
                )}
                {isActive && showLabels && item.adminOnly && !item.badge && (
                  <span
                    style={{
                      marginLeft: "auto",
                      background: "#ef4444",
                      color: "white",
                      fontSize: "10px",
                      padding: "2px 8px",
                      borderRadius: "100px",
                      fontWeight: 700,
                    }}
                  >
                    ADMIN
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            onClick={handleLogout}
            className="sidebar-btn"
            style={{ color: "#f87171" }}
          >
            <LogOut size={20} />
            {showLabels && <span>Logout</span>}
          </button>
        </div>
      </motion.aside>

      {/* Main Content */}
      <main className="main-container">
        <header className="main-header">
          <div
            style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}
          >
            <button
              onClick={() => setMobileNavOpen(true)}
              className="mobile-nav-toggle"
              aria-label="Apri menu di navigazione"
            >
              <Menu size={22} />
            </button>
            <img
              src={
                user.picture ||
                "https://ui-avatars.com/api/?name=" +
                  (user.name || "U") +
                  "&background=00e5ff&color=000"
              }
              alt="Profile"
              className="avatar"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.target.src =
                  "https://ui-avatars.com/api/?name=" +
                  (user.name || "U") +
                  "&background=00e5ff&color=000";
              }}
            />
            <div className="header-user-info">
              <p style={{ fontSize: "0.875rem", fontWeight: 700 }}>
                {user.name} {user.surname}
              </p>
              <p
                style={{
                  fontSize: "0.625rem",
                  color: "var(--text-dim)",
                  textTransform: "uppercase",
                  letterSpacing: "0.1em",
                }}
              >
                {isOwner ? "Proprietario" : (user.staffRole?.name || "Platform User")}
              </p>
            </div>
          </div>
          <div style={{ opacity: 0.4 }}>
            <Bell size={20} />
          </div>
        </header>

        <div className="dashboard-content">
          <Routes>
            <Route path="/" element={<DashboardHome />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/security" element={<Profile />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/support" element={<Support />} />
            <Route path="/downloads" element={isOwner ? <Navigate to="/dashboard/admin-downloads" replace /> : <Downloads />} />
            {can("quotes.view") && <Route path="/quotes" element={<AdminQuotes />} />}
            {can("jobs.view") && <Route path="/jobs" element={<AdminJobs />} />}
            {can("teammedia.use") && <Route path="/team-media" element={<TeamMedia />} />}
            {can("orders.view") && <Route path="/admin-orders" element={<AdminOrders />} />}
            {can("products.view") && <Route path="/admin-products" element={<AdminProducts />} />}
            {can("coupons.view") && <Route path="/coupons" element={<AdminCoupons />} />}
            {can("coupons.view") && <Route path="/holidays" element={<AdminHolidays />} />}
            {can("users.view") && <Route path="/users" element={<Users />} />}
            {can("downloads.view") && <Route path="/admin-downloads" element={<AdminDownloads />} />}
            {can("analytics.view") && <Route path="/stats" element={<AdminStats />} />}
            {can("newsletter.view") && <Route path="/newsletter" element={<NewsletterAdmin />} />}
            {can("maintenance.manage") && <Route path="/admin-maintenance" element={<AdminMaintenance />} />}
            {isOwner && (
              <>
                <Route path="/admin-roles" element={<AdminRoles />} />
                <Route path="/messages" element={<Messages />} />
                <Route path="/admin-sync" element={<AdminSync />} />
                <Route path="/admin-danger" element={<AdminDangerZone />} />
              </>
            )}
          </Routes>
        </div>
      </main>
    </div>
  );
};

export default DashboardLayout;
