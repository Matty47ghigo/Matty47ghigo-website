import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ShieldCheck, Plus, Pencil, Trash2, Search, UserCheck } from 'lucide-react';
import api from '../../utils/api';

// Ruoli e personale (solo proprietario): crea ruoli con permessi
// per sezione e assegnali agli utenti registrati assunti.
const AdminRoles = () => {
    const [roles, setRoles] = useState([]);
    const [permissionCatalog, setPermissionCatalog] = useState([]);
    const [users, setUsers] = useState([]);
    const [search, setSearch] = useState('');
    const [editingId, setEditingId] = useState(null);
    const [form, setForm] = useState({ name: '', description: '', permissions: [] });
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');

    const load = async () => {
        try {
            const [rolesRes, usersRes] = await Promise.all([
                api.get('/api/admin/roles'),
                api.get('/api/users').catch(() => ({ data: [] })),
            ]);
            setRoles(rolesRes.data.roles || []);
            setPermissionCatalog(rolesRes.data.permissions || []);
            setUsers(Array.isArray(usersRes.data) ? usersRes.data : []);
        } catch (err) {
            setError(err.response?.data?.message || 'Errore caricamento ruoli');
        }
    };

    useEffect(() => { load(); }, []);

    const togglePermission = (key) => {
        setForm((prev) => ({
            ...prev,
            permissions: prev.permissions.includes(key)
                ? prev.permissions.filter((p) => p !== key)
                : [...prev.permissions, key],
        }));
    };

    const resetForm = () => {
        setEditingId(null);
        setForm({ name: '', description: '', permissions: [] });
    };

    const saveRole = async () => {
        setError(''); setMessage('');
        try {
            if (editingId) {
                await api.put(`/api/admin/roles/${editingId}`, form);
                setMessage(`Ruolo "${form.name}" aggiornato.`);
            } else {
                await api.post('/api/admin/roles', form);
                setMessage(`Ruolo "${form.name}" creato. Ora assegnalo qui sotto alla persona assunta.`);
            }
            resetForm();
            load();
        } catch (err) {
            setError(err.response?.data?.message || 'Errore salvataggio ruolo');
        }
    };

    const editRole = (role) => {
        setEditingId(role._id);
        setForm({ name: role.name, description: role.description || '', permissions: role.permissions || [] });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const deleteRole = async (role) => {
        if (!confirm(`Eliminare il ruolo "${role.name}"? Chi lo ha torna cliente normale.`)) return;
        try {
            await api.delete(`/api/admin/roles/${role._id}`);
            setMessage(`Ruolo "${role.name}" eliminato.`);
            if (editingId === role._id) resetForm();
            load();
        } catch (err) {
            setError(err.response?.data?.message || 'Errore eliminazione ruolo');
        }
    };

    const assignRole = async (user, roleId) => {
        setError(''); setMessage('');
        try {
            await api.put(`/api/admin/users/${user._id}/staff-role`, { roleId: roleId || null });
            const role = roles.find((r) => r._id === roleId);
            setMessage(role
                ? `${user.email} ora ha il ruolo "${role.name}". Al prossimo accesso (o ricaricando la dashboard) vedra' solo le sezioni permesse.`
                : `${user.email} non ha piu' un ruolo: torna cliente normale.`);
            load();
        } catch (err) {
            setError(err.response?.data?.message || 'Errore assegnazione ruolo');
        }
    };

    const assignableUsers = useMemo(() => {
        const q = search.trim().toLowerCase();
        return users
            .filter((u) => !u.isAdmin)
            .filter((u) => !q || `${u.name || ''} ${u.surname || ''} ${u.email || ''}`.toLowerCase().includes(q));
    }, [users, search]);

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
                        <ShieldCheck style={{ color: 'white', opacity: 0.5 }} /> Ruoli e personale
                    </h2>
                    <p className="text-muted text-sm">
                        Se assumi personale, crea un ruolo (es. Assistenza, Sviluppatore, Moderatore, Vendite),
                        scegli cosa puo' vedere e fare, poi assegnalo all'utente registrato. Il personale vede
                        solo le sezioni permesse e non puo' modificare ruoli ne' diventare admin. Tu resti
                        proprietario con tutti i permessi.
                    </p>
                </div>

                {message && <div className="card" style={{ borderColor: 'rgba(74,222,128,0.4)', color: '#4ade80', fontSize: '0.875rem' }}>{message}</div>}
                {error && <div className="card" style={{ borderColor: 'rgba(239,68,68,0.4)', color: '#f87171', fontSize: '0.875rem' }}>{error}</div>}

                <div className="card">
                    <h3 className="text-lg font-bold mb-4">{editingId ? 'Modifica ruolo' : 'Crea un ruolo'}</h3>
                    <div style={{ display: 'grid', gap: '1rem' }}>
                        <input style={inputStyle} placeholder="Nome ruolo (es. Assistenza)" value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })} />
                        <input style={inputStyle} placeholder="Descrizione (facoltativa)" value={form.description}
                            onChange={(e) => setForm({ ...form, description: e.target.value })} />
                        <div>
                            <p className="text-xs text-dim" style={{ marginBottom: '0.5rem', fontWeight: 700 }}>
                                Permessi (nessuno spuntato = non vede nessuna sezione staff)
                            </p>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0.5rem' }}>
                                {permissionCatalog.map((perm) => (
                                    <label key={perm.key} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.85rem', cursor: 'pointer' }}>
                                        <input type="checkbox" checked={form.permissions.includes(perm.key)}
                                            onChange={() => togglePermission(perm.key)} style={{ marginTop: '0.2rem' }} />
                                        <span>{perm.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                            <button className="btn-primary" style={{ width: 'auto', padding: '0.75rem 1.25rem' }} onClick={saveRole}>
                                <Plus size={16} /> {editingId ? 'Salva modifiche' : 'Crea ruolo'}
                            </button>
                            {editingId && (
                                <button className="btn-primary" style={{ width: 'auto', padding: '0.75rem 1.25rem', background: 'rgba(255,255,255,0.05)' }} onClick={resetForm}>
                                    Annulla
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div style={{ padding: '1.25rem 1.25rem 0' }}>
                        <h3 className="text-lg font-bold">Ruoli creati ({roles.length})</h3>
                    </div>
                    {roles.length === 0 ? (
                        <p className="text-muted text-sm" style={{ padding: '1.25rem' }}>Nessun ruolo ancora. Creane uno qui sopra.</p>
                    ) : (
                        <div className="table-container">
                            <table className="table">
                                <thead>
                                    <tr style={{ background: 'rgba(255,255,255,0.01)' }}>
                                        <th>Ruolo</th><th>Permessi</th><th>Persone</th><th className="text-right">Azioni</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {roles.map((role) => (
                                        <tr key={role._id}>
                                            <td>
                                                <p style={{ fontWeight: 700, color: 'white', fontSize: '0.875rem' }}>{role.name}</p>
                                                {role.description && <p style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>{role.description}</p>}
                                            </td>
                                            <td style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                                                {(role.permissions || []).length === 0
                                                    ? 'Nessun permesso'
                                                    : role.permissions.map((key) => permissionCatalog.find((p) => p.key === key)?.label || key).join(' · ')}
                                            </td>
                                            <td style={{ fontSize: '0.875rem' }}>{role.usersCount || 0}</td>
                                            <td className="text-right">
                                                <button onClick={() => editRole(role)} title="Modifica" style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', marginRight: '0.75rem' }}>
                                                    <Pencil size={16} />
                                                </button>
                                                <button onClick={() => deleteRole(role)} title="Elimina" style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer' }}>
                                                    <Trash2 size={16} />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div style={{ padding: '1.25rem' }}>
                        <h3 className="text-lg font-bold mb-2 flex-center" style={{ justifyContent: 'flex-start', gap: '0.5rem' }}>
                            <UserCheck size={18} /> Assegna un ruolo
                        </h3>
                        <p className="text-muted text-sm" style={{ marginBottom: '1rem' }}>
                            La persona deve prima registrarsi sul sito con la sua email. Poi cercala qui e scegli il ruolo;
                            con "Nessun ruolo" torna cliente normale.
                        </p>
                        <div style={{ position: 'relative' }}>
                            <Search size={16} style={{ position: 'absolute', left: '0.75rem', top: '0.85rem', opacity: 0.4 }} />
                            <input style={{ ...inputStyle, paddingLeft: '2.25rem' }} placeholder="Cerca per nome o email..."
                                value={search} onChange={(e) => setSearch(e.target.value)} />
                        </div>
                    </div>
                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr style={{ background: 'rgba(255,255,255,0.01)' }}>
                                    <th>Utente registrato</th><th>Ruolo attuale</th><th>Assegna</th>
                                </tr>
                            </thead>
                            <tbody>
                                {assignableUsers.map((user) => (
                                    <tr key={user._id}>
                                        <td>
                                            <p style={{ fontWeight: 700, color: 'white', fontSize: '0.875rem' }}>{user.name} {user.surname}</p>
                                            <p style={{ fontSize: '0.75rem', color: 'var(--text-dim)', fontWeight: 600 }}>{user.email}</p>
                                        </td>
                                        <td style={{ fontSize: '0.875rem' }}>{user.staffRole?.name || 'Cliente normale'}</td>
                                        <td>
                                            <select
                                                value={user.staffRole?._id || ''}
                                                onChange={(e) => assignRole(user, e.target.value)}
                                                style={{ ...inputStyle, width: 'auto', minWidth: '180px', background: '#111' }}
                                            >
                                                <option value="">Nessun ruolo</option>
                                                {roles.map((role) => (
                                                    <option key={role._id} value={role._id}>{role.name}</option>
                                                ))}
                                            </select>
                                        </td>
                                    </tr>
                                ))}
                                {assignableUsers.length === 0 && (
                                    <tr><td colSpan={3} style={{ color: 'var(--text-dim)', fontSize: '0.875rem' }}>Nessun utente trovato.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </motion.div>
        </div>
    );
};

export default AdminRoles;
