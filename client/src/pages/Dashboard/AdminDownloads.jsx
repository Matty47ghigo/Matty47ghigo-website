import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Download, LifeBuoy, ShoppingCart, CheckCircle, Clock, ChevronDown, ChevronUp } from "lucide-react";
import api from "../../utils/api";
import DeliveryManager from "../../components/DeliveryManager";

// Pannello admin "Area Download Utenti": elenco clienti con ordini e
// ticket collegati; aprendo la scheda utente Mattia invia file/link/
// note e segna l'ordine Completato. Tutto sincronizzato con ticket e
// Area Download del cliente.
const AdminDownloads = () => {
  const [users, setUsers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openUserId, setOpenUserId] = useState(null);
  const [selectedOrderByUser, setSelectedOrderByUser] = useState({});
  const [busyOrderId, setBusyOrderId] = useState(null);

  const fetchAll = useCallback(async () => {
    try {
      const [usersRes, ordersRes] = await Promise.all([
        api.get("/api/admin/download-customers"),
        api.get("/api/shop/admin/orders").catch(() => ({ data: [] })),
      ]);
      setUsers(Array.isArray(usersRes.data) ? usersRes.data : []);
      setOrders(Array.isArray(ordersRes.data) ? ordersRes.data : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Solo ordini veri acquistati (pagati/in lavorazione), non pending/cancellati.
  const ordersOf = (user) =>
    orders.filter(
      (o) =>
        String(o.userId?._id || o.userId || "") === String(user._id) &&
        ["processing", "completed"].includes(o.status),
    );

  const setDeliveryStatus = async (order, deliveryStatus) => {
    try {
      setBusyOrderId(order._id);
      await api.patch(`/api/admin/orders/${order._id}/delivery-status`, { deliveryStatus });
      await fetchAll();
    } catch (err) {
      alert(err.response?.data?.message || "Errore aggiornamento stato");
    } finally {
      setBusyOrderId(null);
    }
  };

  // Solo clienti veri: non admin e con almeno un acquisto.
  // (Il server filtra gia'; qui e' una seconda difesa.)
  const customers = users.filter((u) => !u.isAdmin && ordersOf(u).length > 0);
  const sortedUsers = [...customers].sort((a, b) => {
    const score = (u) => ordersOf(u).length * 10 + (u.ticketsCount || 0) * 5 + (u.deliveriesCount || 0);
    return score(b) - score(a);
  });

  return (
    <div style={{ maxWidth: "1152px" }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex-col gap-8">
        <div>
          <h2 className="text-3xl font-bold mb-2 flex-center" style={{ justifyContent: "flex-start", gap: "0.75rem" }}>
            <Download style={{ color: "white", opacity: 0.5 }} /> Area Download Utenti
          </h2>
          <p className="text-muted text-sm" style={{ lineHeight: 1.6 }}>
            Apri la scheda di un cliente: vedi ordini e ticket collegati,
            con <strong>Invia</strong> aggiungi file zip, link GitHub/sito,
            accessi e note nella sua Area Download privata. Quando hai
            inviato tutto, clicca <strong>Completato</strong>: il cliente
            vedra' "Ordine completato" (prima vede "In attesa").
          </p>
        </div>

        {loading ? (
          <p className="text-muted text-sm">Caricamento...</p>
        ) : sortedUsers.length === 0 ? (
          <p className="text-muted text-sm">
            Nessun cliente con acquisti per ora. Qui compaiono solo utenti
            registrati non admin che hanno acquistato: gli admin e chi non
            ha mai comprato non vengono mostrati.
          </p>
        ) : (
          <div style={{ display: "grid", gap: "1rem" }}>
            {sortedUsers.map((user) => {
              const userOrders = ordersOf(user);
              const isOpen = openUserId === user._id;
              const selectedOrderId = selectedOrderByUser[user._id] || userOrders[0]?._id || "";
              const selectedOrder = userOrders.find((o) => o._id === selectedOrderId) || null;
              const linkedTicket = (user.tickets || []).find((t) => String(t.orderId || "") === String(selectedOrderId));
              return (
                <div key={user._id} className="card" style={{ padding: "1.25rem" }}>
                  <button
                    onClick={() => setOpenUserId(isOpen ? null : user._id)}
                    style={{ width: "100%", background: "none", border: "none", color: "white", cursor: "pointer", display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "center", justifyContent: "space-between", textAlign: "left", padding: 0 }}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
                      <img src={user.picture || "/favicon.png"} alt="" referrerPolicy="no-referrer" style={{ width: "2.5rem", height: "2.5rem", borderRadius: "50%", objectFit: "cover", border: "1px solid var(--border-subtle)" }} />
                      <span>
                        <span style={{ display: "block", fontWeight: 800 }}>{user.name} {user.surname}</span>
                        <span className="text-muted" style={{ fontSize: "0.75rem", fontWeight: 600 }}>{user.email}</span>
                      </span>
                    </span>
                    <span style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap", fontSize: "0.75rem", fontWeight: 700 }}>
                      <span><ShoppingCart size={13} style={{ verticalAlign: "-2px" }} /> {userOrders.length} ordini</span>
                      <span style={{ color: (user.openTicketsCount || 0) > 0 ? "#4ade80" : "inherit" }}>
                        <LifeBuoy size={13} style={{ verticalAlign: "-2px" }} /> {user.ticketsCount || 0} ticket{(user.openTicketsCount || 0) > 0 ? ` (${user.openTicketsCount} aperti)` : ""}
                      </span>
                      <span><Download size={13} style={{ verticalAlign: "-2px" }} /> {user.deliveriesCount || 0} consegne</span>
                      {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </span>
                  </button>

                  {isOpen && (
                    <div style={{ marginTop: "1.25rem", borderTop: "1px solid var(--border-subtle)", paddingTop: "1.25rem" }}>
                      <h4 style={{ fontWeight: 800, marginBottom: "0.6rem" }}>Ordini e stato consegna</h4>
                      {userOrders.length === 0 ? (
                        <p className="text-muted text-sm">Nessun ordine collegato a questo utente.</p>
                      ) : userOrders.map((order) => (
                        <div key={order._id} style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center", justifyContent: "space-between", padding: "0.6rem 0", borderTop: "1px solid rgba(255,255,255,0.04)" }}>
                          <button
                            onClick={() => setSelectedOrderByUser({ ...selectedOrderByUser, [user._id]: order._id })}
                            style={{ background: "none", border: "none", color: selectedOrderId === order._id ? "#00e5ff" : "white", cursor: "pointer", fontWeight: 700, fontSize: "0.875rem", textAlign: "left", padding: 0 }}
                          >
                            {order.orderNumber || order._id} · {(order.items || []).map((it) => it.name).join(", ")}
                            <span className="text-muted" style={{ fontWeight: 600 }}> [{order.status}]</span>
                          </button>
                          <span style={{ display: "inline-flex", gap: "0.5rem", alignItems: "center" }}>
                            <span style={{ fontSize: "0.7rem", fontWeight: 900, padding: "0.25rem 0.7rem", borderRadius: "100px", color: order.deliveryStatus === "completed" ? "#052e16" : "#451a03", background: order.deliveryStatus === "completed" ? "#4ade80" : "#fbbf24", display: "inline-flex", gap: "0.3rem", alignItems: "center" }}>
                              {order.deliveryStatus === "completed" ? <CheckCircle size={12} /> : <Clock size={12} />}
                              {order.deliveryStatus === "completed" ? "Ordine completato" : "In attesa"}
                            </span>
                            {order.deliveryStatus === "completed" ? (
                              <button onClick={() => setDeliveryStatus(order, "pending")} disabled={busyOrderId === order._id} className="btn-secondary" style={{ padding: "0.4rem 0.8rem", fontSize: "0.7rem" }}>
                                Rimetti In attesa
                              </button>
                            ) : (
                              <button onClick={() => setDeliveryStatus(order, "completed")} disabled={busyOrderId === order._id} className="btn-primary" style={{ padding: "0.4rem 0.8rem", fontSize: "0.7rem" }}>
                                Completato
                              </button>
                            )}
                          </span>
                        </div>
                      ))}

                      <h4 style={{ fontWeight: 800, margin: "1.25rem 0 0.6rem" }}>Ticket collegati</h4>
                      {(user.tickets || []).length === 0 ? (
                        <p className="text-muted text-sm">Nessun ticket. Il cliente puo' aprirlo da Assistenza: il bot gli chiedera' il codice ordine e colleghera' tutto in automatico.</p>
                      ) : (user.tickets || []).map((ticket) => (
                        <p key={ticket._id} style={{ margin: "0.3rem 0", fontSize: "0.875rem" }}>
                          <Link to={`/dashboard/support?ticket=${ticket._id}`} style={{ color: "#00e5ff", fontWeight: 700 }}>{ticket.subject}</Link>
                          <span className="text-muted"> [{ticket.status}]{ticket.orderNumber ? ` · Ordine ${ticket.orderNumber}` : " · senza ordine"}</span>
                        </p>
                      ))}

                      <h4 style={{ fontWeight: 800, margin: "1.25rem 0 0.6rem" }}>
                        Invia nella sua Area Download{selectedOrder ? ` (ordine ${selectedOrder.orderNumber || ""})` : ""}
                      </h4>
                      <DeliveryManager
                        userId={user._id}
                        tickets={user.tickets || []}
                        orders={userOrders}
                        presetOrderId={selectedOrderId}
                        presetTicketId={linkedTicket?._id || ""}
                        onChanged={fetchAll}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default AdminDownloads;
