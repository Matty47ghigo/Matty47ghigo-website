// Pipeline Team Media condivisa (confermata da Mattia 30/12/2026):
// Strategist -> Copywriter -> Designer -> Social Media Manager ->
// Mattia (approva, oppure rimanda indietro e il giro ricomincia).
// Finche' un ruolo non ha nessun membro assegnato la sua fase viene
// SALTATA: oggi collabora solo il Social Media Manager, quindi il
// giro e' Mattia -> Social Media Manager -> Mattia. Quando un ruolo
// avra' un membro, la sua fase si attiva da sola (nessun nome fisso).
const STAGES = [
    { key: 'strategist', roleName: 'Strategist', label: 'Strategist', task: 'Strategia del contenuto' },
    { key: 'copywriter', roleName: 'Copywriter', label: 'Copywriter', task: 'Testi e caption' },
    { key: 'designer', roleName: 'Designer', label: 'Designer', task: 'Grafica / visual' },
    { key: 'social', roleName: 'Social Media Manager', label: 'Social Media Manager', task: 'Contenuto pronto da pubblicare' },
];
const STAGE_KEYS = STAGES.map((s) => s.key);
const stageByKey = (key) => STAGES.find((s) => s.key === key) || null;

// Ruolo personale -> fase della pipeline (per nome ruolo).
function stageForRoleName(roleName) {
    const name = String(roleName || '').trim().toLowerCase();
    if (!name) return null;
    const exact = STAGES.find((s) => s.roleName.toLowerCase() === name);
    if (exact) return exact.key;
    if (name.includes('social media')) return 'social';
    if (name.includes('strateg')) return 'strategist';
    if (name.includes('copy')) return 'copywriter';
    if (name.includes('design')) return 'designer';
    return null;
}

// Fasi attive = ruoli con almeno un membro assegnato, in ordine.
function activeStages(presentStageKeys) {
    const present = new Set(presentStageKeys || []);
    return STAGE_KEYS.filter((k) => present.has(k));
}

// Prima fase del giro (dove parte / riparte un progetto).
// Nessun ruolo presente: va diretto a Mattia ('owner').
function firstStage(presentStageKeys) {
    const active = activeStages(presentStageKeys);
    return active.length ? active[0] : 'owner';
}

// Fase effettiva di un progetto: se la fase salvata appartiene a un
// ruolo ora vuoto, si salta alla prossima fase attiva (o a Mattia),
// cosi' un progetto non resta mai bloccato in attesa di nessuno.
function effectiveStage(stage, presentStageKeys) {
    if (stage === 'owner' || stage === 'approved' || stage === 'rejected') return stage;
    const active = activeStages(presentStageKeys);
    if (active.includes(stage)) return stage;
    const idx = STAGE_KEYS.indexOf(stage);
    const next = active.find((k) => STAGE_KEYS.indexOf(k) > idx);
    return next || 'owner';
}

// Dopo aver completato una fase: prossima fase attiva o Mattia.
function nextStage(stage, presentStageKeys) {
    const active = activeStages(presentStageKeys);
    const idx = STAGE_KEYS.indexOf(stage);
    const next = active.find((k) => STAGE_KEYS.indexOf(k) > idx);
    return next || 'owner';
}

// Chi puo' completare la fase corrente: Mattia sempre (anche per
// sbloccare/provare), il membro solo se il suo ruolo e' quella fase.
function canAdvance({ isOwner, roleName, stage, presentStageKeys }) {
    const eff = effectiveStage(stage, presentStageKeys);
    if (!STAGE_KEYS.includes(eff)) return false;
    if (isOwner) return true;
    return stageForRoleName(roleName) === eff;
}

module.exports = { STAGES, STAGE_KEYS, stageByKey, stageForRoleName, activeStages, firstStage, effectiveStage, nextStage, canAdvance };
