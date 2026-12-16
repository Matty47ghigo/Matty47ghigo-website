import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShoppingCart,
  Package,
  Clock,
  CheckCircle,
  XCircle,
  Search,
  Filter,
  ChevronRight,
  User,
  Mail,
  Calendar,
  DollarSign,
  Eye,
  RefreshCw,
  CreditCard,
  ExternalLink,
  LifeBuoy,
  Download,
} from "lucide-react";
import api from "../../utils/api";
import { Link } from "react-router-dom";
import DeliveryManager from "../../components/DeliveryManager";
import { STRIPE_DASHBOARD_URL } from "../../utils/links";

// Calendly: un tipo di evento "Consulenza 1 o 2 ore" con
// duration_options [60, 120] (il piano permette un solo tipo attivo).
// Il pulsante dipende dalle ore acquistate; su Calendly va selezionata
// la durata corrispondente al checkout: 1 ora o 2 ore.
const CALENDLY_LINKS = {
  1: "https://calendly.com/mattiaghigo60/consulenza-1-o-2-ore",
  2: "https://calendly.com/mattiaghigo60/consulenza-1-o-2-ore",
};
const getConsultationBookings = (order) =>
  (order?.items || [])
    .filter(
      (item) => item?.options?.ore || /consulenza/i.test(item?.name || ""),
    )
    .flatMap((item) => {
      let remaining =
        Number(item?.options?.ore) || Number(item?.quantity) || 0;
      const bookings = [];
      while (remaining > 0) {
        const hours = Math.min(2, remaining);
        bookings.push({
          name: item?.name || "Consulenza",
          hours,
          url: CALENDLY_LINKS[hours],
        });
        remaining -= hours;
      }
      return bookings;
    });

const AdminOrders = () => {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [bookingForm, setBookingForm] = useState(null);
  const [savingBooking, setSavingBooking] = useState(false);
  const [filter, setFilter] = useState("all");
  // Ticket + consegne sincronizzati con l'ordine selezionato
  const [orderContext, setOrderContext] = useState(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [stats, setStats] = useState({
    total: 0,
    pending: 0,
    processing: 0,
    completed: 0,
    totalRevenue: 0,
  });

  useEffect(() => {
    fetchOrders();
  }, []);

  // Precompila il modulo prenotazione quando si apre il dettaglio ordine.
  useEffect(() => {
    if (!selectedOrder) {
      setBookingForm(null);
      return;
    }
    const b = selectedOrder.booking || {};
    const toLocal = (v) => {
      if (!v) return "";
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return "";
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    setBookingForm({
      calendlyUrl:
        b.calendlyUrl &&
        !b.calendlyUrl.includes("/30min") &&
        !b.calendlyUrl.includes("/consulenza-1-ora") &&
        !b.calendlyUrl.includes("/consulenza-2-ore")
          ? b.calendlyUrl
          : getConsultationBookings(selectedOrder)[0]?.url ||
            CALENDLY_LINKS[1],
      calendlyEventUri: b.calendlyEventUri || "",
      meetUrl: b.meetUrl || "",
      inviteeName: b.inviteeName || "",
      inviteeEmail: b.inviteeEmail || "",
      startTime: toLocal(b.startTime),
      endTime: toLocal(b.endTime),
      status: b.status || "booked",
      slotsBooked: b.slotsBooked || "",
    });
  }, [selectedOrder]);

  // Quando apri un ordine, carica ticket collegati e ticket del
  // cliente (per collegarli) dalla stessa fonte dell'Area Download.
  useEffect(() => {
    if (!selectedOrder?._id) { setOrderContext(null); return; }
    let cancelled = false;
    setContextLoading(true);
    api.get(`/api/admin/orders/${selectedOrder._id}/context`)
      .then((res) => { if (!cancelled) setOrderContext(res.data); })
      .catch((err) => { console.error("Errore contesto ordine:", err); if (!cancelled) setOrderContext(null); })
      .finally(() => { if (!cancelled) setContextLoading(false); });
    return () => { cancelled = true; };
  }, [selectedOrder?._id]);

  const linkTicketToOrder = async (ticketId) => {
    if (!selectedOrder) return;
    try {
      await api.patch(`/api/tickets/${ticketId}/link-order`, { orderId: selectedOrder._id });
      const res = await api.get(`/api/admin/orders/${selectedOrder._id}/context`);
      setOrderContext(res.data);
    } catch (err) {
      alert(err.response?.data?.message || "Errore collegamento ticket");
    }
  };

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const res = await api.get("/api/shop/admin/orders");
      setOrders(res.data);

      // Calculate stats
      // Fatturato = somma dei totali SOLO degli ordini completati (pagati).
      // Ordini in attesa / annullati / bozze (total mancante) non contano:
      // un coupon 100% (es. BENVENUTO100 su €299) lascia total €0, quindi
      // non gonfia il fatturato con il prezzo di listino.
      const newStats = res.data.reduce(
        (acc, order) => {
          acc.total += 1;
          acc[order.status] = (acc[order.status] || 0) + 1;
          if (order.status === "completed") {
            acc.totalRevenue += getOrderTotal(order);
          }
          return acc;
        },
        { total: 0, pending: 0, processing: 0, completed: 0, totalRevenue: 0 },
      );
      setStats(newStats);
    } catch (error) {
      console.error("Error fetching orders:", error);
    } finally {
      setLoading(false);
    }
  };

  const updateOrderStatus = async (orderId, newStatus) => {
    try {
      await api.patch(`/api/shop/orders/${orderId}/status`, {
        status: newStatus,
      });
      fetchOrders(); // Refresh data
      if (selectedOrder?._id === orderId) {
        setSelectedOrder((prev) => ({ ...prev, status: newStatus }));
      }
    } catch (error) {
      console.error("Error updating order:", error);
      alert("Errore durante l'aggiornamento dell'ordine");
    }
  };

  // Consulenze: le ore acquistate sono in items[].options.ore (la quantità
  // nel carrello è uguale alle ore, 1-2 per consulenza). Su Calendly c'è
  // l'evento "Consulenza 1 o 2 ore" (duration_options 60/120): il
  // pulsante dipende dalle ore acquistate e la durata va selezionata lì.
  const getConsultationHours = (order) =>
    (order?.items || [])
      .filter(
        (item) =>
          item?.options?.ore || /consulenza/i.test(item?.name || ""),
      )
      .reduce(
        (sum, item) =>
          sum + (Number(item?.options?.ore) || Number(item?.quantity) || 0),
        0,
      );
  const isConsultationOrder = (order) => getConsultationHours(order) > 0;

  // Registra/aggiorna la prenotazione Calendly dell'ordine. I dati vanno
  // verificati in Calendly: il link Google Meet è nel campo
  // location.join_url dell'evento (GET /scheduled_events/{uuid}) e
  // nome/email dell'invitato da GET /scheduled_events/{uuid}/invitees.
  // Il server non ha un token Calendly, quindi non può leggerli da solo.
  const saveBooking = async () => {
    if (!selectedOrder || !bookingForm) return;
    try {
      setSavingBooking(true);
      const res = await api.patch(
        `/api/shop/orders/${selectedOrder._id}/booking`,
        bookingForm,
      );
      if (res?.data) setSelectedOrder(res.data);
      fetchOrders();
    } catch (error) {
      console.error("Error saving booking:", error);
      alert("Errore durante il salvataggio della prenotazione");
    } finally {
      setSavingBooking(false);
    }
  };

  const formatPrice = (price) => {
    return new Intl.NumberFormat("it-IT", {
      style: "currency",
      currency: "EUR",
    }).format(price);
  };

  // Totale effettivamente pagato: il campo total salvato dal server,
  // gia scontato (max(0, subtotal - discount)). Se manca ma c'e un
  // subtotal salvato, lo ricalcola da subtotal - discount. Se manca
  // del tutto (bozze da /cart/sync, solo items, nessun totale),
  // vale 0: una bozza non e un ordine pagato.
  // Cosi un servizio da €299 o €199 con coupon 100% mostra €0,00.
  const getOrderTotal = (order) => {
    if (typeof order?.total === "number" && !Number.isNaN(order.total)) {
      return Math.max(0, order.total);
    }
    if (typeof order?.subtotal !== "number") return 0;
    return Math.max(0, order.subtotal - (order?.discount || 0));
  };

  const getOrderSubtotal = (order) => {
    if (typeof order?.subtotal === "number") return order.subtotal;
    return (order?.items || []).reduce(
      (sum, item) => sum + (item?.price || 0) * (item?.quantity || 1),
      0,
    );
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const getStatusConfig = (status) => {
    const configs = {
      pending: {
        color: "#ffc107",
        bg: "rgba(255, 193, 7, 0.1)",
        icon: <Clock size={14} />,
        label: "In Attesa",
      },
      processing: {
        color: "#0ea5e9",
        bg: "rgba(14, 165, 233, 0.1)",
        icon: <Package size={14} />,
        label: "In Corso",
      },
      completed: {
        color: "#22c55e",
        bg: "rgba(34, 197, 94, 0.1)",
        icon: <CheckCircle size={14} />,
        label: "Completato",
      },
      cancelled: {
        color: "#ef4444",
        bg: "rgba(239, 68, 68, 0.1)",
        icon: <XCircle size={14} />,
        label: "Cancellato",
      },
    };
    return configs[status] || configs["pending"];
  };

  const filteredOrders = orders.filter((order) => {
    const matchesFilter = filter === "all" || order.status === filter;
    const matchesSearch =
      order.orderNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.billingInfo?.fullName
        ?.toLowerCase()
        .includes(searchTerm.toLowerCase()) ||
      order.billingInfo?.email
        ?.toLowerCase()
        .includes(searchTerm.toLowerCase()) ||
      order.items?.some((item) =>
        item.name?.toLowerCase().includes(searchTerm.toLowerCase()),
      );
    return matchesFilter && matchesSearch;
  });

  if (loading) {
    return (
      <div style={{ maxWidth: "1400px" }}>
        <div
          className="flex-center"
          style={{ height: "60vh", color: "var(--text-dim)" }}
        >
          <p>Caricamento ordini...</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: "1400px" }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <div style={{ marginBottom: "2rem" }}>
          <h2 className="text-3xl font-bold mb-2">
            Gestione <span className="text-gradient">Ordini</span>
          </h2>
          <p className="text-muted text-sm">
            Visualizza e gestisci tutti gli ordini dello shop.
          </p>
        </div>

        {/* Stats Cards */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: "1rem",
            marginBottom: "2rem",
          }}
        >
          <div className="card text-center" style={{ padding: "1.25rem" }}>
            <p className="text-xs text-dim font-bold uppercase tracking-widest mb-1">
              Totale
            </p>
            <p className="text-2xl font-bold">{stats.total}</p>
          </div>
          <div
            className="card text-center"
            style={{ padding: "1.25rem", borderColor: "#ffc107" }}
          >
            <p
              className="text-xs"
              style={{
                color: "#ffc107",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
              }}
            >
              In Attesa
            </p>
            <p className="text-2xl font-bold" style={{ color: "#ffc107" }}>
              {stats.pending || 0}
            </p>
          </div>
          <div
            className="card text-center"
            style={{ padding: "1.25rem", borderColor: "#0ea5e9" }}
          >
            <p
              className="text-xs"
              style={{
                color: "#0ea5e9",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
              }}
            >
              In Corso
            </p>
            <p className="text-2xl font-bold" style={{ color: "#0ea5e9" }}>
              {stats.processing || 0}
            </p>
          </div>
          <div
            className="card text-center"
            style={{ padding: "1.25rem", borderColor: "#22c55e" }}
          >
            <p
              className="text-xs"
              style={{
                color: "#22c55e",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
              }}
            >
              Completati
            </p>
            <p className="text-2xl font-bold" style={{ color: "#22c55e" }}>
              {stats.completed || 0}
            </p>
          </div>
          <a
            href={STRIPE_DASHBOARD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="card text-center"
            title="Apri la Dashboard di Stripe"
            style={{
              padding: "1.25rem",
              display: "block",
              textDecoration: "none",
              color: "inherit",
              cursor: "pointer",
              transition: "border-color 0.2s ease, transform 0.2s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "rgba(0,229,255,0.5)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--border-subtle)";
              e.currentTarget.style.transform = "none";
            }}
          >
            <p className="text-xs text-dim font-bold uppercase tracking-widest mb-1">
              Fatturato
            </p>
            <p
              className="text-2xl font-bold"
              style={{ color: "var(--accent)" }}
            >
              {formatPrice(stats.totalRevenue)}
            </p>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                marginTop: "0.5rem",
                fontSize: "0.65rem",
                fontWeight: 800,
                color: "var(--text-dim)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Apri Stripe <ExternalLink size={12} />
            </span>
          </a>
        </div>

        {/* Filters & Search */}
        <div
          style={{
            display: "flex",
            gap: "1rem",
            marginBottom: "1.5rem",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              display: "flex",
              gap: "0.5rem",
              background: "rgba(255,255,255,0.02)",
              borderRadius: "50px",
              padding: "0.25rem",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {["all", "pending", "processing", "completed", "cancelled"].map(
              (f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  style={{
                    padding: "0.5rem 1rem",
                    borderRadius: "50px",
                    border: "none",
                    background:
                      filter === f ? "rgba(255,255,255,0.1)" : "transparent",
                    color: "white",
                    cursor: "pointer",
                    fontSize: "0.85rem",
                    fontWeight: 600,
                    textTransform: "capitalize",
                  }}
                >
                  {f === "all" ? "Tutti" : getStatusConfig(f).label}
                </button>
              ),
            )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              flex: 1,
              minWidth: "250px",
              background: "rgba(255,255,255,0.02)",
              borderRadius: "50px",
              padding: "0.5rem 1rem",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <Search size={18} style={{ opacity: 0.4 }} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cerca per ordine, cliente o servizio..."
              style={{
                flex: 1,
                background: "transparent",
                border: "none",
                color: "white",
                fontSize: "0.9rem",
                outline: "none",
              }}
            />
          </div>

          <button
            onClick={fetchOrders}
            className="btn-secondary"
            style={{ padding: "0.75rem 1rem", borderRadius: "50px" }}
          >
            <RefreshCw size={16} />
          </button>
        </div>

        {/* Orders Table */}
        <div className="card" style={{ overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                minWidth: "720px",
                borderCollapse: "collapse",
              }}
            >
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "left",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Ordine
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "left",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Cliente
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "left",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Servizi
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "center",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Metodo
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "center",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Stato
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "right",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Totale
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "right",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Data
                  </th>
                  <th
                    style={{
                      padding: "1rem",
                      textAlign: "center",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Azioni
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td
                      colSpan="7"
                      style={{
                        padding: "3rem",
                        textAlign: "center",
                        color: "var(--text-muted)",
                      }}
                    >
                      Nessun ordine trovato
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => {
                    const statusConfig = getStatusConfig(order.status);
                    return (
                      <tr
                        key={order._id}
                        style={{
                          borderBottom: "1px solid var(--border-subtle)",
                          cursor: "pointer",
                        }}
                        onClick={() => setSelectedOrder(order)}
                      >
                        <td style={{ padding: "1rem" }}>
                          <span style={{ fontWeight: 700, fontSize: "0.9rem" }}>
                            #
                            {order.orderNumber?.slice(-8).toUpperCase() ||
                              order._id?.slice(-8).toUpperCase()}
                          </span>
                        </td>
                        <td style={{ padding: "1rem" }}>
                          <div>
                            <div
                              style={{ fontWeight: 600, fontSize: "0.9rem" }}
                            >
                              {order.billingInfo?.fullName ||
                                `${order.billingInfo?.firstName || ""} ${order.billingInfo?.lastName || ""}`}
                            </div>
                            <div
                              style={{
                                fontSize: "0.8rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {order.billingInfo?.email}
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: "1rem" }}>
                          <div style={{ maxWidth: "200px" }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: "0.85rem",
                                marginBottom: "0.25rem",
                              }}
                            >
                              {order.items?.length === 1
                                ? order.items[0].name
                                : `${order.items?.length} servizi`}
                            </div>
                            {order.items?.length > 1 && (
                              <div
                                style={{
                                  fontSize: "0.75rem",
                                  color: "var(--text-muted)",
                                }}
                              >
                                {order.items
                                  .slice(0, 2)
                                  .map((i) => i.name)
                                  .join(", ")}
                                {order.items.length > 2 &&
                                  ` +${order.items.length - 2}`}
                              </div>
                            )}
                          </div>
                        </td>
                        <td style={{ padding: "1rem", textAlign: "center" }}>
                          {order.paymentMethod === "paypal" ? (
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.25rem",
                                padding: "0.25rem 0.5rem",
                                borderRadius: "4px",
                                background: "rgba(0, 48, 135, 0.1)",
                                color: "#003087",
                                fontSize: "0.75rem",
                                fontWeight: 600,
                              }}
                            >
                              <span style={{ fontSize: "1rem" }}>🅿️</span>{" "}
                              PayPal
                            </span>
                          ) : order.paymentMethod === "stripe" ? (
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.25rem",
                                padding: "0.25rem 0.5rem",
                                borderRadius: "4px",
                                background: "rgba(99, 91, 255, 0.1)",
                                color: "#635bff",
                                fontSize: "0.75rem",
                                fontWeight: 600,
                              }}
                            >
                              <CreditCard size={14} /> Stripe
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {order.paymentMethod || "-"}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: "1rem", textAlign: "center" }}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.35rem",
                              padding: "0.35rem 0.75rem",
                              borderRadius: "50px",
                              background: statusConfig.bg,
                              color: statusConfig.color,
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                            }}
                          >
                            {statusConfig.icon}
                            {statusConfig.label}
                          </span>
                        </td>
                        <td
                          style={{
                            padding: "1rem",
                            textAlign: "right",
                            fontWeight: 700,
                            fontSize: "1rem",
                          }}
                        >
                          {formatPrice(getOrderTotal(order))}
                          {(order.discount > 0 || order.couponCode) && (
                            <div
                              style={{
                                fontSize: "0.75rem",
                                fontWeight: 400,
                                color: "var(--text-muted)",
                                marginTop: "0.25rem",
                              }}
                            >
                              {formatPrice(getOrderSubtotal(order))}
                              {order.discount > 0 && (
                                <> − {formatPrice(order.discount)}</>
                              )}
                              {order.couponCode && <> ({order.couponCode})</>}
                            </div>
                          )}
                        </td>
                        <td
                          style={{
                            padding: "1rem",
                            textAlign: "right",
                            fontSize: "0.8rem",
                            color: "var(--text-muted)",
                          }}
                        >
                          {formatDate(order.createdAt || order.date)}
                        </td>
                        <td style={{ padding: "1rem", textAlign: "center" }}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedOrder(order);
                            }}
                            style={{
                              background: "rgba(255,255,255,0.05)",
                              border: "none",
                              padding: "0.5rem",
                              borderRadius: "0.5rem",
                              cursor: "pointer",
                              color: "white",
                            }}
                          >
                            <Eye size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </motion.div>

      {/* Order Detail Modal */}
      <AnimatePresence>
        {selectedOrder && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedOrder(null)}
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(0,0,0,0.8)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 200,
              padding: "1rem",
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "var(--bg-black)",
                borderRadius: "1.5rem",
                maxWidth: "700px",
                width: "100%",
                maxHeight: "90vh",
                overflow: "auto",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: "1.5rem",
                  borderBottom: "1px solid var(--border-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  position: "sticky",
                  top: 0,
                  background: "var(--bg-black)",
                  zIndex: 10,
                }}
              >
                <div>
                  <h3 style={{ fontSize: "1.25rem", fontWeight: 700 }}>
                    Ordine #
                    {selectedOrder.orderNumber ||
                      selectedOrder._id?.slice(-8).toUpperCase()}
                  </h3>
                  <p
                    style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}
                  >
                    Creato il{" "}
                    {formatDate(selectedOrder.createdAt || selectedOrder.date)}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedOrder(null)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    padding: "0.5rem",
                  }}
                >
                  <XCircle size={24} />
                </button>
              </div>

              {/* Content */}
              <div style={{ padding: "1.5rem" }}>
                {/* Status Actions */}
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    marginBottom: "1.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  {["pending", "processing", "completed", "cancelled"].map(
                    (status) => (
                      <button
                        key={status}
                        onClick={() =>
                          updateOrderStatus(selectedOrder._id, status)
                        }
                        disabled={selectedOrder.status === status}
                        style={{
                          padding: "0.5rem 1rem",
                          borderRadius: "50px",
                          border: "none",
                          background:
                            selectedOrder.status === status
                              ? getStatusConfig(status).bg
                              : "rgba(255,255,255,0.05)",
                          color:
                            selectedOrder.status === status
                              ? getStatusConfig(status).color
                              : "var(--text-muted)",
                          cursor:
                            selectedOrder.status === status
                              ? "default"
                              : "pointer",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          opacity: selectedOrder.status === status ? 1 : 0.6,
                        }}
                      >
                        {getStatusConfig(status).label}
                      </button>
                    ),
                  )}
                </div>

                {/* Customer Info */}
                <div style={{ marginBottom: "1.5rem" }}>
                  <h4
                    style={{
                      fontSize: "0.85rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      marginBottom: "0.75rem",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Informazioni Cliente
                  </h4>
                  <div className="card" style={{ padding: "1rem" }}>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fit, minmax(150px, 1fr))",
                        gap: "1rem",
                      }}
                    >
                      <div>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            marginBottom: "0.25rem",
                          }}
                        >
                          Nome
                        </p>
                        <p style={{ fontWeight: 600 }}>
                          {selectedOrder.billingInfo?.fullName ||
                            `${selectedOrder.billingInfo?.firstName || ""} ${selectedOrder.billingInfo?.lastName || ""}`}
                        </p>
                      </div>
                      <div>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            marginBottom: "0.25rem",
                          }}
                        >
                          Email
                        </p>
                        <p style={{ fontWeight: 600 }}>
                          {selectedOrder.billingInfo?.email}
                        </p>
                      </div>
                      <div>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            marginBottom: "0.25rem",
                          }}
                        >
                          Telefono
                        </p>
                        <p style={{ fontWeight: 600 }}>
                          {selectedOrder.billingInfo?.phone || "-"}
                        </p>
                      </div>
                      {selectedOrder.billingInfo?.company && (
                        <div>
                          <p
                            style={{
                              fontSize: "0.75rem",
                              color: "var(--text-muted)",
                              marginBottom: "0.25rem",
                            }}
                          >
                            Azienda
                          </p>
                          <p style={{ fontWeight: 600 }}>
                            {selectedOrder.billingInfo.company}
                          </p>
                        </div>
                      )}
                      <div>
                        <p
                          style={{
                            fontSize: "0.75rem",
                            color: "var(--text-muted)",
                            marginBottom: "0.25rem",
                          }}
                        >
                          Indirizzo
                        </p>
                        <p style={{ fontWeight: 600 }}>
                          {selectedOrder.billingInfo?.address},{" "}
                          {selectedOrder.billingInfo?.postalCode}{" "}
                          {selectedOrder.billingInfo?.city}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Items */}
                <div style={{ marginBottom: "1.5rem" }}>
                  <h4
                    style={{
                      fontSize: "0.85rem",
                      fontWeight: 700,
                      color: "var(--text-dim)",
                      marginBottom: "0.75rem",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    Servizi Ordinati
                  </h4>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.75rem",
                    }}
                  >
                    {selectedOrder.items?.map((item, i) => (
                      <div
                        key={i}
                        className="card"
                        style={{
                          padding: "1rem",
                          display: "flex",
                          gap: "1rem",
                          alignItems: "center",
                        }}
                      >
                        <div
                          style={{
                            width: "50px",
                            height: "50px",
                            borderRadius: "0.75rem",
                            overflow: "hidden",
                            background: "rgba(255,255,255,0.05)",
                            flexShrink: 0,
                          }}
                        >
                          {item.image && (
                            <img
                              src={item.image}
                              alt={item.name}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                              }}
                            />
                          )}
                        </div>
                        <div style={{ flex: 1 }}>
                          <p
                            style={{ fontWeight: 600, marginBottom: "0.25rem" }}
                          >
                            {item.name}
                          </p>
                          <p
                            style={{
                              fontSize: "0.8rem",
                              color: "var(--text-muted)",
                            }}
                          >
                            Qty: {item.quantity} × {formatPrice(item.price)}
                          </p>
                        </div>
                        <p style={{ fontWeight: 700 }}>
                          {formatPrice(item.price * item.quantity)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Prenotazione Calendly (solo consulenze) */}
                {isConsultationOrder(selectedOrder) && (
                  <div style={{ marginBottom: "1.5rem" }}>
                    <h4
                      style={{
                        fontSize: "0.85rem",
                        fontWeight: 700,
                        color: "var(--text-dim)",
                        marginBottom: "0.75rem",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                      }}
                    >
                      Prenotazione Calendly
                    </h4>
                    <div className="card" style={{ padding: "1rem" }}>
                      <p
                        style={{
                          fontSize: "0.9rem",
                          color: "var(--text-muted)",
                          marginBottom: "0.75rem",
                          lineHeight: 1.6,
                        }}
                      >
                        Consulenza da {getConsultationHours(selectedOrder)}{" "}
                        {getConsultationHours(selectedOrder) === 1
                          ? "ora"
                          : "ore"}
                        : il cliente deve prenotare su Calendly selezionando
                        la durata acquistata al checkout (1 ora o 2 ore)
                        {getConsultationBookings(selectedOrder).length > 1
                          ? ", un appuntamento per ciascuna consulenza"
                          : ""}
                        .
                      </p>
                      <div
                        style={{
                          display: "flex",
                          gap: "0.5rem",
                          flexWrap: "wrap",
                          marginBottom: "0.75rem",
                        }}
                      >
                        {getConsultationBookings(selectedOrder).map(
                          (booking, index) => (
                            <a
                              key={`${booking.name}-${booking.hours}-${index}`}
                              href={booking.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                color: "var(--accent)",
                                fontWeight: 600,
                                fontSize: "0.9rem",
                                textDecoration: "none",
                              }}
                            >
                              Link Calendly {booking.hours}{" "}
                              {booking.hours === 1 ? "ora" : "ore"}
                              {getConsultationBookings(selectedOrder).length >
                              1
                                ? ` — ${booking.name}`
                                : ""}{" "}
                              ↗
                            </a>
                          ),
                        )}
                        <a
                          href="https://calendly.com/app/scheduled_events"
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            color: "var(--accent)",
                            fontWeight: 600,
                            fontSize: "0.9rem",
                            textDecoration: "none",
                          }}
                        >
                          Vedi le prenotazioni su Calendly ↗
                        </a>
                      </div>
                      {selectedOrder.booking?.meetUrl ||
                      selectedOrder.booking?.startTime ? (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "repeat(auto-fit, minmax(150px, 1fr))",
                            gap: "1rem",
                            marginBottom: "0.75rem",
                          }}
                        >
                          <div>
                            <p
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted)",
                                marginBottom: "0.25rem",
                              }}
                            >
                              Invitato
                            </p>
                            <p style={{ fontWeight: 600 }}>
                              {selectedOrder.booking?.inviteeName || "-"}
                            </p>
                            <p
                              style={{
                                fontSize: "0.85rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {selectedOrder.booking?.inviteeEmail || ""}
                            </p>
                          </div>
                          <div>
                            <p
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted)",
                                marginBottom: "0.25rem",
                              }}
                            >
                              Data e ora
                            </p>
                            <p style={{ fontWeight: 600 }}>
                              {selectedOrder.booking?.startTime
                                ? formatDate(selectedOrder.booking.startTime)
                                : "-"}
                            </p>
                            {selectedOrder.booking?.slotsBooked && (
                              <p
                                style={{
                                  fontSize: "0.85rem",
                                  color: "var(--text-muted)",
                                }}
                              >
                                {selectedOrder.booking.slotsBooked} appuntamenti
                                prenotati
                              </p>
                            )}
                          </div>
                          <div>
                            <p
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted)",
                                marginBottom: "0.25rem",
                              }}
                            >
                              Google Meet
                            </p>
                            {selectedOrder.booking?.meetUrl ? (
                              <a
                                href={selectedOrder.booking.meetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  color: "var(--accent)",
                                  fontWeight: 600,
                                  textDecoration: "none",
                                }}
                              >
                                Apri il Meet ↗
                              </a>
                            ) : (
                              <p style={{ fontWeight: 600 }}>-</p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <p
                          style={{
                            fontSize: "0.9rem",
                            color: "var(--text-muted)",
                            marginBottom: "0.75rem",
                          }}
                        >
                          Nessuna prenotazione registrata per questo ordine.
                          Verificala su Calendly e registrala qui sotto.
                        </p>
                      )}
                      {bookingForm && (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "repeat(auto-fit, minmax(200px, 1fr))",
                            gap: "0.75rem",
                          }}
                        >
                          <input
                            placeholder="Link Calendly prenotazione"
                            value={bookingForm.calendlyUrl}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                calendlyUrl: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            placeholder="Link Google Meet"
                            value={bookingForm.meetUrl}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                meetUrl: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            placeholder="Nome invitato"
                            value={bookingForm.inviteeName}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                inviteeName: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            placeholder="Email invitato"
                            value={bookingForm.inviteeEmail}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                inviteeEmail: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            type="datetime-local"
                            value={bookingForm.startTime}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                startTime: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            type="datetime-local"
                            value={bookingForm.endTime}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                endTime: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                          <input
                            type="number"
                            min="1"
                            placeholder="Appuntamenti prenotati"
                            value={bookingForm.slotsBooked}
                            onChange={(e) =>
                              setBookingForm({
                                ...bookingForm,
                                slotsBooked: e.target.value,
                              })
                            }
                            style={{
                              padding: "0.6rem",
                              borderRadius: "0.5rem",
                              border: "1px solid var(--border-subtle)",
                              background: "rgba(255,255,255,0.05)",
                              color: "white",
                            }}
                          />
                        </div>
                      )}
                      <button
                        onClick={saveBooking}
                        disabled={savingBooking}
                        style={{
                          marginTop: "0.75rem",
                          padding: "0.6rem 1.25rem",
                          borderRadius: "50px",
                          border: "none",
                          background: "var(--accent)",
                          color: "white",
                          fontWeight: 600,
                          cursor: savingBooking ? "default" : "pointer",
                          opacity: savingBooking ? 0.6 : 1,
                        }}
                      >
                        {savingBooking
                          ? "Salvataggio..."
                          : "Salva prenotazione"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Ticket + Area Download sincronizzati con questo ordine */}
                <div className="card" style={{ padding: "1rem", marginBottom: "1.5rem" }}>
                  <h4 style={{ fontSize: "0.95rem", fontWeight: 800, marginBottom: "0.75rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <LifeBuoy size={18} /> Ticket collegati a questo ordine
                  </h4>
                  {contextLoading ? (
                    <p className="text-muted text-sm">Caricamento ticket...</p>
                  ) : !orderContext ? (
                    <p className="text-muted text-sm">Ticket non caricati. Riapri l'ordine per riprovare.</p>
                  ) : (
                    <>
                      {(orderContext.linkedTickets || []).length === 0 ? (
                        <p className="text-muted text-sm" style={{ marginBottom: "0.75rem" }}>
                          Nessun ticket collegato a questo ordine. Se il cliente
                          ha aperto un ticket scrivendo il codice ordine, collegalo qui sotto.
                        </p>
                      ) : (orderContext.linkedTickets || []).map((ticket) => (
                        <p key={ticket._id} style={{ margin: "0.35rem 0", fontSize: "0.875rem" }}>
                          <Link to={`/dashboard/support?ticket=${ticket._id}`} style={{ color: "#00e5ff", fontWeight: 700 }}>
                            {ticket.subject}
                          </Link>
                          <span className="text-muted"> [{ticket.status}] · {ticket.userId?.name || ""} {ticket.userId?.email || ""}</span>
                        </p>
                      ))}
                      {(orderContext.userTickets || []).filter((t) => !(orderContext.linkedTickets || []).some((lt) => lt._id === t._id)).length > 0 && (
                        <div style={{ marginTop: "0.75rem" }}>
                          <p className="text-muted text-sm" style={{ marginBottom: "0.4rem" }}>Altri ticket di questo cliente (collegabili a questo ordine):</p>
                          {(orderContext.userTickets || [])
                            .filter((t) => !(orderContext.linkedTickets || []).some((lt) => lt._id === t._id))
                            .map((ticket) => (
                              <p key={ticket._id} style={{ margin: "0.35rem 0", fontSize: "0.875rem", display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
                                <Link to={`/dashboard/support?ticket=${ticket._id}`} style={{ color: "#00e5ff", fontWeight: 600 }}>
                                  {ticket.subject}
                                </Link>
                                <span className="text-muted">[{ticket.status}]</span>
                                <button onClick={() => linkTicketToOrder(ticket._id)} className="btn-secondary" style={{ padding: "0.3rem 0.7rem", fontSize: "0.7rem" }}>
                                  Collega a questo ordine
                                </button>
                              </p>
                            ))}
                        </div>
                      )}
                    </>
                  )}

                  <h4 style={{ fontSize: "0.95rem", fontWeight: 800, margin: "1.5rem 0 0.75rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <Download size={18} /> Area Download del cliente
                  </h4>
                  <p className="text-muted text-sm" style={{ marginBottom: "1rem", lineHeight: 1.6 }}>
                    Aggiungi qui file zip, link GitHub, link del sito sul
                    dominio del cliente, note/accessi: tutto sincronizzato
                    con questo ordine e con il ticket selezionato, visibile
                    solo al cliente in Dashboard -&gt; Download.
                  </p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center", marginBottom: "1rem" }}>
                    <span style={{ fontSize: "0.75rem", fontWeight: 900, padding: "0.3rem 0.8rem", borderRadius: "100px", color: selectedOrder.deliveryStatus === "completed" ? "#052e16" : "#451a03", background: selectedOrder.deliveryStatus === "completed" ? "#4ade80" : "#fbbf24" }}>
                      {selectedOrder.deliveryStatus === "completed" ? "Ordine completato" : "In attesa"}
                    </span>
                    <button
                      onClick={async () => {
                        const next = selectedOrder.deliveryStatus === "completed" ? "pending" : "completed";
                        try {
                          await api.patch(`/api/admin/orders/${selectedOrder._id}/delivery-status`, { deliveryStatus: next });
                          setSelectedOrder((prev) => ({ ...prev, deliveryStatus: next }));
                          fetchOrders();
                        } catch (err) { alert(err.response?.data?.message || "Errore stato consegna"); }
                      }}
                      className={selectedOrder.deliveryStatus === "completed" ? "btn-secondary" : "btn-primary"}
                      style={{ padding: "0.5rem 1rem", fontSize: "0.8rem" }}
                    >
                      {selectedOrder.deliveryStatus === "completed" ? "Rimetti In attesa" : "Completato: ho inviato tutto"}
                    </button>
                  </div>
                  <DeliveryManager
                    userId={orderContext?.order?.userId || selectedOrder.userId?._id || selectedOrder.userId || null}
                    tickets={orderContext?.userTickets || []}
                    orders={[selectedOrder]}
                    presetOrderId={selectedOrder._id}
                    presetTicketId={(orderContext?.linkedTickets || [])[0]?._id || ""}
                  />
                </div>

                {/* Totals */}
                <div className="card" style={{ padding: "1rem" }}>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        color: "var(--text-muted)",
                      }}
                    >
                      <span>Subtotale</span>
                      <span>
                        {formatPrice(
                          getOrderSubtotal(selectedOrder),
                        )}
                      </span>
                    </div>
                    {selectedOrder.discount > 0 && (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          color: "#22c55e",
                        }}
                      >
                        <span>
                          Sconto{" "}
                          {selectedOrder.couponCode &&
                            `(${selectedOrder.couponCode})`}
                        </span>
                        <span>-{formatPrice(selectedOrder.discount)}</span>
                      </div>
                    )}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "1.25rem",
                        fontWeight: 700,
                        paddingTop: "0.75rem",
                        borderTop: "1px solid var(--border-subtle)",
                      }}
                    >
                      <span>Totale</span>
                      <span style={{ color: "var(--accent)" }}>
                        {formatPrice(getOrderTotal(selectedOrder))}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AdminOrders;

