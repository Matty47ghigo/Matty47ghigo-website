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
  Tag,
  Mail,
  Package,
  RefreshCw,
  Download,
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

const DashboardLayout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isSidebarOpen, setSidebarOpen] = useState(true);
  const [isMobileNavOpen, setMobileNavOpen] = useState(false);
  const user = JSON.parse(localStorage.getItem("user") || "{}");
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
    { name: "Pagamenti", path: "/dashboard/payments", icon: CreditCard },
    { name: "Assistenza", path: "/dashboard/support", icon: LifeBuoy },
  ];

  if (user.isAdmin) {
    navItems.push(
      {
        name: "Ordini Shop",
        path: "/dashboard/admin-orders",
        icon: ShoppingCart,
        adminOnly: true,
      },
      {
        name: "Prodotti",
        path: "/dashboard/admin-products",
        icon: Package,
        adminOnly: true,
      },
      {
        name: "Coupon",
        path: "/dashboard/coupons",
        icon: Tag,
        adminOnly: true,
      },
      {
        name: "Analytics",
        path: "/dashboard/stats",
        icon: BarChart3,
        adminOnly: true,
      },
      { name: "Utenti", path: "/dashboard/users", icon: User, adminOnly: true },
      {
        name: "Area Download Utenti",
        path: "/dashboard/admin-downloads",
        icon: Download,
        adminOnly: true,
      },
      {
        name: "Newsletter",
        path: "/dashboard/newsletter",
        icon: Mail,
        adminOnly: true,
      },
      {
        name: "Sincronizza tutto",
        path: "/dashboard/admin-sync",
        icon: RefreshCw,
        adminOnly: true,
      },
      {
        name: "Danger Zone",
        path: "/dashboard/admin-danger",
        icon: ShieldAlert,
        adminOnly: true,
      },
    );
  } else {
    navItems.splice(
      3,
      0,
      {
        name: "Ordini",
        path: "/dashboard/orders",
        icon: ShoppingCart,
      },
      // Sezione Download da cliente: solo utenti non admin.
      // L'admin vede solo "Area Download Utenti" qui sotto.
      { name: "Download", path: "/dashboard/downloads", icon: Download },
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
                {isActive && showLabels && item.adminOnly && (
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
                {user.isAdmin ? "Administrator" : "Platform User"}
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
            <Route path="/payments" element={<Payments />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/support" element={<Support />} />
            <Route path="/downloads" element={user.isAdmin ? <Navigate to="/dashboard/admin-downloads" replace /> : <Downloads />} />
            {user.isAdmin && (
              <>
                <Route path="/admin-orders" element={<AdminOrders />} />
                <Route path="/admin-products" element={<AdminProducts />} />
                <Route path="/coupons" element={<AdminCoupons />} />
                <Route path="/users" element={<Users />} />
                <Route path="/admin-downloads" element={<AdminDownloads />} />
                <Route path="/messages" element={<Messages />} />
                <Route path="/stats" element={<AdminStats />} />
                <Route path="/newsletter" element={<NewsletterAdmin />} />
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
