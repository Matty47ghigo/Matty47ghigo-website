import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Shield, Globe, Calendar, CheckCircle, Clock, LifeBuoy, Upload, Download, Trash2, X } from 'lucide-react';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB, come lato server
const CHUNK_SIZE = 3 * 1024 * 1024; // pezzi da 3 MB (limite Vercel ~4.5MB/richiesta)

const formatSize = (bytes) => {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const Users = () => {
    const [users, setUsers] = useState([]);
    // Pannello consegne: carica file sul cliente selezionato
    const [panelUser, setPanelUser] = useState(null);
    const [deliveries, setDeliveries] = useState([]);
    const [panelOrders, setPanelOrders] = useState([]);
    const [form, setForm] = useState({ title: '', notes: '', ticketId: '', orderId: '' });
    const [file, setFile] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [panelMsg, setPanelMsg] = useState('');
    const [panelError, setPanelError] = useState('');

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
        setForm({ title: '', notes: '', ticketId: '', orderId: '' });
        setFile(null);
        setProgress(0);
        setPanelMsg('');
        setPanelError('');
        setDeliveries([]);
        setPanelOrders([]);
        try {
            const [delRes, ordRes] = await Promise.all([
                api.get(`/api/admin/users/${user._id}/downloads`),
                api.get(`/api/users/${user._id}/orders`).catch(() => ({ data: [] })),
            ]);
            setDeliveries(Array.isArray(delRes.data) ? delRes.data : []);
            setPanelOrders(Array.isArray(ordRes.data) ? ordRes.data : []);
        } catch (err) {
            console.error(err);
            setPanelError('Errore caricamento consegne del cliente.');
        }
    };

    const refreshPanel = async (user) => {
        try {
            const res = await api.get(`/api/admin/users/${user._id}/downloads`);
            setDeliveries(Array.isArray(res.data) ? res.data : []);
        } catch (err) { console.error(err); }
        fetchUsers();
    };

    const handleUpload = async () => {
        if (!panelUser || uploading) return;
        setPanelError('');
        setPanelMsg('');
        if (!file) { setPanelError('Scegli un file da caricare (zip, cartella zippata, qualsiasi file).'); return; }
        if (!form.title.trim()) { setPanelError('Inserisci un titolo per la consegna.'); return; }
        if (file.size > MAX_FILE_SIZE) {
            setPanelError(`File troppo grande (${formatSize(file.size)}): massimo 50 MB. Comprimilo in zip o dividilo.`);
            return;
        }
        setUploading(true);
        setProgress(0);
        try {
            const initRes = await api.post(`/api/admin/users/${panelUser._id}/downloads/init`, {
                title: form.title.trim(),
                notes: form.notes.trim(),
                fileName: file.name,
                mimeType: file.type || 'application/octet-stream',
                size: file.size,
                ticketId: form.ticketId || undefined,
                orderId: form.orderId || undefined,
            });
            const deliveryId = initRes.data.delivery._id;
            const chunkSize = initRes.data.chunkSize || CHUNK_SIZE;
            const totalChunks = Math.ceil(file.size / chunkSize);
            for (let i = 0; i < totalChunks; i += 1) {
                const chunk = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
                // eslint-disable-next-line no-await-in-loop
                await api.post(`/api/admin/downloads/${deliveryId}/chunks/${i}`, chunk, {
                    headers: { 'Content-Type': 'application/octet-stream' },
                });
                setProgress(Math.round(((i + 1) / totalChunks) * 100));
            }
            await api.post(`/api/admin/downloads/${deliveryId}/complete`, {});
            setPanelMsg(`Fatto: "${form.title.trim()}" caricato per ${panelUser.name || panelUser.email}. Lo trova in Dashboard -> Download${form.ticketId ? ' e gli ho scritto nel ticket' : ''}.`);
            setForm({ title: '', notes: '', ticketId: '', orderId: '' });
            setFile(null);
            await refreshPanel(panelUser);
        } catch (err) {
            console.error(err);
            setPanelError(err.response?.data?.message || 'Caricamento non riuscito. Riprova.');
        } finally {
            setUploading(false);
        }
    };

    const handleDeleteDelivery = async (delivery) => {
        if (!confirm(`Eliminare la consegna "${delivery.title}" (${delivery.fileName})? Il cliente non potra' piu' scaricarla.`)) return;
        try {
            await api.delete(`/api/admin/downloads/${delivery._id}`);
            if (panelUser) await refreshPanel(panelUser);
        } catch (err) {
            alert(err.response?.data?.message || 'Errore eliminazione consegna');
        }
    };

    const inputStyle = {
        width: '100%', padding: '0.75rem', background: 'rgba(255,255,255,0.02)',
        border: '1px solid var(--border-subtle)', borderRadius: '0.75rem',
        color: 'white', fontSize: '0.875rem',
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
                                                    <Upload size={12} /> Carica file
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
                        onClick={() => !uploading && setPanelUser(null)}
                    >
                        <motion.div
                            initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }}
                            className="card"
                            style={{ width: '100%', maxWidth: '640px', padding: '1.75rem', marginTop: '2rem' }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1rem' }}>
                                <div>
                                    <h3 className="text-xl font-bold">Carica file per {panelUser.name} {panelUser.surname}</h3>
                                    <p className="text-muted text-sm">{panelUser.email} · il file apparira' nella sua Dashboard -&gt; Download, solo per lui.</p>
                                </div>
                                <button onClick={() => !uploading && setPanelUser(null)} className="btn-secondary" style={{ padding: '0.5rem' }} aria-label="Chiudi">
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

                            <div className="flex-col gap-4" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                                <input
                                    type="text" placeholder="Titolo consegna (es. Il tuo bot Discord pronto)"
                                    value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
                                    style={inputStyle}
                                />
                                <textarea
                                    placeholder="Note per il cliente (opzionale): come attivarlo/installarlo, ecc."
                                    value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
                                    rows={3} style={{ ...inputStyle, resize: 'vertical' }}
                                />
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                    <select value={form.ticketId} onChange={(e) => setForm({ ...form, ticketId: e.target.value })} style={inputStyle}>
                                        <option value="">Ticket collegato (opzionale)</option>
                                        {(panelUser.tickets || []).map((ticket) => (
                                            <option key={ticket._id} value={ticket._id}>{ticket.subject} [{ticket.status}]</option>
                                        ))}
                                    </select>
                                    <select value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })} style={inputStyle}>
                                        <option value="">Ordine collegato (opzionale)</option>
                                        {panelOrders.map((order) => (
                                            <option key={order._id} value={order._id}>
                                                {order.orderNumber || order._id} · {(order.items || []).map((it) => it.name).join(', ')} [{order.status}]
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <input
                                        type="file"
                                        onChange={(e) => setFile(e.target.files?.[0] || null)}
                                        style={{ color: 'white', fontSize: '0.85rem', width: '100%' }}
                                    />
                                    <p className="text-muted text-sm" style={{ marginTop: '0.35rem' }}>
                                        Zip, cartella zippata o qualsiasi file, massimo 50 MB.
                                        {file ? ` Selezionato: ${file.name} (${formatSize(file.size)})` : ' Per una cartella: comprimila prima in .zip.'}
                                    </p>
                                </div>

                                {uploading && (
                                    <div>
                                        <div style={{ height: '8px', background: 'rgba(255,255,255,0.08)', borderRadius: '100px', overflow: 'hidden' }}>
                                            <div style={{ height: '100%', width: `${progress}%`, background: '#00e5ff', transition: 'width 0.2s' }} />
                                        </div>
                                        <p className="text-muted text-sm" style={{ marginTop: '0.35rem' }}>Caricamento... {progress}%</p>
                                    </div>
                                )}
                                {panelError && <p className="text-sm" style={{ color: '#f87171' }}>{panelError}</p>}
                                {panelMsg && <p className="text-sm" style={{ color: '#4ade80' }}>{panelMsg}</p>}

                                <button onClick={handleUpload} disabled={uploading} className="btn-primary" style={{ opacity: uploading ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                                    <Upload size={16} /> {uploading ? `Caricamento ${progress}%` : 'Carica sul cliente'}
                                </button>
                            </div>

                            <div style={{ marginTop: '1.75rem' }}>
                                <h4 style={{ fontWeight: 800, marginBottom: '0.75rem' }}>File gia' consegnati a questo cliente</h4>
                                {deliveries.length === 0 ? (
                                    <p className="text-muted text-sm">Nessuna consegna ancora.</p>
                                ) : deliveries.map((delivery) => (
                                    <div key={delivery._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', padding: '0.75rem 0', borderTop: '1px solid var(--border-subtle)' }}>
                                        <div>
                                            <p style={{ fontWeight: 700, color: 'white', fontSize: '0.875rem' }}>{delivery.title}</p>
                                            <p className="text-muted" style={{ fontSize: '0.75rem' }}>
                                                {delivery.fileName} · {formatSize(delivery.size)} · {new Date(delivery.createdAt).toLocaleDateString('it-IT')}
                                                {delivery.status !== 'ready' ? ' · caricamento incompleto' : ` · scaricato ${delivery.downloadCount || 0} volte`}
                                                {delivery.orderNumber ? ` · Ordine ${delivery.orderNumber}` : ''}
                                            </p>
                                        </div>
                                        <button onClick={() => handleDeleteDelivery(delivery)} className="btn-secondary" style={{ padding: '0.5rem', color: '#f87171' }} title="Elimina consegna">
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default Users;
