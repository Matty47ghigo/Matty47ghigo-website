import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Shield, Globe, Calendar, CheckCircle, Clock, LifeBuoy, Upload, Download, X } from 'lucide-react';
import DeliveryManager from '../../components/DeliveryManager';

const Users = () => {
    const [users, setUsers] = useState([]);
    // Pannello consegne: file/link/note sul cliente selezionato
    const [panelUser, setPanelUser] = useState(null);
    const [panelOrders, setPanelOrders] = useState([]);

    useEffect(() => {
        fetchUsers();
    }, []);

    const fetchUsers = () => {
        api.get('/api/users')
            .then(res => setUsers(res.data))
            .catch(err => console.error(err));
    };

    const toggleRole = async (userId, isAdmin) => {
        try {
            await api.patch(`/api/users/${userId}/role`, { isAdmin: !isAdmin });
            fetchUsers();
        } catch (err) {
            alert('Errore aggiornamento ruolo');
        }
    };

    const toggleBan = async (userId, isBanned) => {
        if (!isBanned && !confirm('Sei sicuro di voler bannare questo utente? L\'account non potrà più autenticarsi.')) return;
        try {
            await api.patch(`/api/users/${userId}/ban`, { isBanned: !isBanned });
            fetchUsers();
        } catch (err) {
            alert('Errore ban utente');
        }
    };

    const openPanel = async (user) => {
        setPanelUser(user);
        setPanelOrders([]);
        try {
            const ordRes = await api.get(`/api/users/${user._id}/orders`).catch(() => ({ data: [] }));
            setPanelOrders(Array.isArray(ordRes.data) ? ordRes.data : []);
        } catch (err) { console.error(err); }
    };

    return (
        <div style={{ maxWidth: '1152px' }}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex-col gap-8">
                <div>
                    <h2 className="text-3xl font-bold mb-2 flex-center" style={{ justifyContent: 'flex-start', gap: '0.75rem' }}>
                        <User style={{ color: 'white', opacity: 0.5 }} /> Utenti Registrati
                    </h2>
                    <p className="text-muted text-sm">Gestisci i profili, vedi i ticket collegati a ogni cliente e carica il file finito direttamente sul cliente: lo scarichera' dalla sua Dashboard -&gt; Download.</p>
                </div>

                <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr style={{ background: 'rgba(255,255,255,0.01)' }}>
                                    <th>Utente</th>
                                    <th>Stato</th>
                                    <th>Ticket</th>
                                    <th>Provider</th>
                                    <th>Ultimo Accesso</th>
                                    <th className="text-right">Azioni</th>
                                </tr>
                            </thead>
                            <tbody>
                                {users.map((user, i) => (
                                    <motion.tr
                                        key={user._id || i}
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        transition={{ delay: i * 0.05 }}
                                    >
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                                <div style={{ position: 'relative' }}>
                                                    <img
                                                        src={user.picture || '/favicon.png'}
                                                        alt="P"
                                                        referrerPolicy="no-referrer"
                                                        style={{ width: '2.5rem', height: '2.5rem', borderRadius: '50%', border: '1px solid var(--border-subtle)', objectFit: 'cover' }}
                                                    />
                                                    {user.isAdmin && (
                                                        <div style={{ position: 'absolute', top: '-0.25rem', right: '-0.25rem', background: '#ef4444', color: 'white', borderRadius: '50%', padding: '2px', border: '2px solid #000' }}>
                                                            <Shield size={10} />
                                                        </div>
                                                    )}
                                                </div>
                                                <div>
                                                    <p style={{ fontWeight: 700, color: 'white', fontSize: '0.875rem' }}>{user.name} {user.surname}</p>
                                                    <p style={{ fontSize: '0.75rem', color: 'var(--text-dim)', fontWeight: 600 }}>{user.email}</p>
                                                    {(user.deliveriesCount || 0) > 0 && (
                                                        <p style={{ fontSize: '0.7rem', color: '#4ade80', fontWeight: 700, marginTop: '0.15rem' }}>
                                                            <Download size={11} style={{ verticalAlign: '-1px' }} /> {user.deliveriesCount} file consegnat{user.deliveriesCount === 1 ? 'o' : 'i'}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                {user.isVerified ? (
                                                    <span className="status-badge status-delivered" style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', fontSize: '8px' }}>
                                                        <CheckCircle size={10} /> Verificato
                                                    </span>
                                                ) : (
                                                    <span className="status-badge status-pending" style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', fontSize: '8px' }}>
                                                        <Clock size={10} /> Pendente
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td>
                                            {(user.ticketsCount || 0) === 0 ? (
                                                <span style={{ color: 'var(--text-dim)', fontSize: '0.75rem', fontWeight: 600 }}>Nessun ticket</span>
                                            ) : (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                                    <span style={{ fontSize: '0.75rem', fontWeight: 800, color: (user.openTicketsCount || 0) > 0 ? '#4ade80' : 'white' }}>
                                                        <LifeBuoy size={12} style={{ verticalAlign: '-2px' }} /> {user.ticketsCount} ticket
                                                        {(user.openTicketsCount || 0) > 0 ? ` (${user.openTicketsCount} aperti)` : ''}
                                                    </span>
                                                    {(user.tickets || []).slice(0, 3).map((ticket) => (
                                                        <Link
                                                            key={ticket._id}
                                                            to={`/dashboard/support?ticket=${ticket._id}`}
                                                            style={{ fontSize: '0.7rem', color: '#00e5ff', textDecoration: 'none', fontWeight: 600, maxWidth: '220px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                                            title={ticket.subject}
                                                        >
                                                            {ticket.subject}{ticket.orderNumber ? ` · ${ticket.orderNumber}` : ''} [{ticket.status}]
                                                        </Link>
                                                    ))}
                                                    {(user.tickets || []).length > 3 && (
                                                        <Link to="/dashboard/support" style={{ fontSize: '0.7rem', color: 'var(--text-dim)', fontWeight: 600 }}>
                                                            + altri {(user.tickets || []).length - 3} in Assistenza
                                                        </Link>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-dim)', fontSize: '0.75rem', fontWeight: 600 }}>
                                                <Globe size={14} style={{ color: 'white', opacity: 0.2 }} />
                                                <span style={{ textTransform: 'capitalize' }}>{user.provider}</span>
                                            </div>
                                        </td>
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'white', fontSize: '0.75rem', fontWeight: 600 }}>
                                                <Calendar size={14} style={{ opacity: 0.2 }} />
                                                {user.lastLogin ? new Date(user.lastLogin).toLocaleDateString() : '-'}
                                            </div>
                                        </td>
                                        <td className="text-right">
                                            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                                                <button
                                                    onClick={() => openPanel(user)}
                                                    className="btn-primary"
                                                    style={{ padding: '0.375rem 0.75rem', fontSize: '0.65rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                                                >
                                                    <Upload size={12} /> Consegne
                                                </button>
                                                <button
                                                    onClick={() => toggleRole(user._id, user.isAdmin)}
                                                    className="btn-secondary"
                                                    style={{ padding: '0.375rem 0.75rem', fontSize: '0.65rem', borderColor: user.isAdmin ? '#00e5ff33' : 'var(--border-subtle)' }}
                                                >
                                                    {user.isAdmin ? 'Rimuovi Admin' : 'Rendi Admin'}
                                                </button>
                                                <button
                                                    onClick={() => toggleBan(user._id, user.isBanned)}
                                                    className="btn-secondary"
                                                    style={{ padding: '0.375rem 0.75rem', fontSize: '0.65rem', borderColor: user.isBanned ? '#4ade8033' : '#ef444433', color: user.isBanned ? '#4ade80' : '#ef4444' }}
                                                >
                                                    {user.isBanned ? 'Riabilita' : 'Banna'}
                                                </button>
                                            </div>
                                        </td>
                                    </motion.tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </motion.div>

            {/* Pannello consegne cliente */}
            <AnimatePresence>
                {panelUser && (
                    <motion.div
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '1rem' }}
                        onClick={() => setPanelUser(null)}
                    >
                        <motion.div
                            initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }}
                            className="card"
                            style={{ width: '100%', maxWidth: '640px', padding: '1.75rem', marginTop: '2rem' }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
                                <div>
                                    <h3 className="text-xl font-bold">Area Download di {panelUser.name} {panelUser.surname}</h3>
                                    <p className="text-muted text-sm">{panelUser.email} · file, link e note appariranno nella sua Dashboard -&gt; Download, solo per lui.</p>
                                </div>
                                <button onClick={() => setPanelUser(null)} className="btn-secondary" style={{ padding: '0.5rem' }} aria-label="Chiudi">
                                    <X size={16} />
                                </button>
                            </div>

                            {(panelUser.tickets || []).length > 0 && (
                                <div style={{ marginBottom: '1rem', fontSize: '0.8rem' }}>
                                    <p style={{ fontWeight: 800, marginBottom: '0.35rem' }}>Ticket collegati</p>
                                    {(panelUser.tickets || []).slice(0, 5).map((ticket) => (
                                        <p key={ticket._id} style={{ margin: '0.15rem 0' }}>
                                            <Link to={`/dashboard/support?ticket=${ticket._id}`} style={{ color: '#00e5ff', fontWeight: 600 }}>
                                                {ticket.subject}
                                            </Link>
                                            <span className="text-muted"> [{ticket.status}]{ticket.orderNumber ? ` · Ordine ${ticket.orderNumber}` : ''}</span>
                                        </p>
                                    ))}
                                </div>
                            )}

                            <DeliveryManager
                                userId={panelUser._id}
                                tickets={panelUser.tickets || []}
                                orders={panelOrders}
                                onChanged={fetchUsers}
                            />
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default Users;
