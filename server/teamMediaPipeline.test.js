const test = require('node:test');
const assert = require('node:assert/strict');
const { stageForRoleName, activeStages, firstStage, effectiveStage, nextStage, canAdvance } = require('./teamMediaPipeline');

test('solo Social Media Manager presente: giro Mattia -> SMM -> Mattia', () => {
    const present = ['social'];
    assert.deepEqual(activeStages(present), ['social']);
    assert.equal(firstStage(present), 'social');
    assert.equal(nextStage('social', present), 'owner');
    // Rimandato indietro da Mattia: riparte dal SMM, non dallo Strategist vuoto.
    assert.equal(firstStage(present), 'social');
});

test('tutti i ruoli presenti: giro completo in ordine', () => {
    const present = ['designer', 'strategist', 'social', 'copywriter'];
    assert.deepEqual(activeStages(present), ['strategist', 'copywriter', 'designer', 'social']);
    assert.equal(firstStage(present), 'strategist');
    assert.equal(nextStage('strategist', present), 'copywriter');
    assert.equal(nextStage('copywriter', present), 'designer');
    assert.equal(nextStage('designer', present), 'social');
    assert.equal(nextStage('social', present), 'owner');
});

test('fasi di ruoli vuoti saltate, progetto mai bloccato', () => {
    assert.equal(effectiveStage('strategist', ['social']), 'social');
    assert.equal(effectiveStage('copywriter', ['designer', 'social']), 'designer');
    assert.equal(effectiveStage('designer', ['social']), 'social');
    assert.equal(effectiveStage('social', []), 'owner');
    assert.equal(firstStage([]), 'owner');
    assert.equal(effectiveStage('approved', []), 'approved');
});

test('ruolo personale -> fase, e chi puo completare', () => {
    assert.equal(stageForRoleName('Social Media Manager'), 'social');
    assert.equal(stageForRoleName('Strategist'), 'strategist');
    assert.equal(stageForRoleName('Copywriter'), 'copywriter');
    assert.equal(stageForRoleName('Designer'), 'designer');
    assert.equal(stageForRoleName('Assistenza'), null);
    assert.equal(canAdvance({ isOwner: false, roleName: 'Social Media Manager', stage: 'social', presentStageKeys: ['social'] }), true);
    assert.equal(canAdvance({ isOwner: false, roleName: 'Social Media Manager', stage: 'copywriter', presentStageKeys: ['copywriter', 'social'] }), false);
    assert.equal(canAdvance({ isOwner: true, roleName: null, stage: 'social', presentStageKeys: ['social'] }), true);
    assert.equal(canAdvance({ isOwner: true, roleName: null, stage: 'owner', presentStageKeys: ['social'] }), false);
});

// Test con ruoli finti (richiesto da Mattia il 30/12/2026): quattro
// membri finti, uno per ruolo, fanno girare un progetto di prova
// Strategist -> Copywriter -> Designer -> Social Media Manager ->
// Mattia, con un rimando indietro che fa ripartire il giro da capo
// e approvazione finale. Solo dati di test: nessun account vero,
// nessun membro finto in produzione.
test('ruoli finti: giro completo, rimando indietro, approvazione', () => {
    const fakeMembers = [
        { name: 'Finto Strategist', roleName: 'Strategist' },
        { name: 'Finto Copywriter', roleName: 'Copywriter' },
        { name: 'Finto Designer', roleName: 'Designer' },
        { name: 'Finto Social Media Manager', roleName: 'Social Media Manager' },
    ];
    const present = fakeMembers.map((m) => stageForRoleName(m.roleName));
    assert.deepEqual(activeStages(present), ['strategist', 'copywriter', 'designer', 'social']);

    // Simula le stesse transizioni delle rotte progetti: advance
    // passa alla fase successiva, decision 'changes' rimanda alla
    // prima fase con giro+1, decision 'approved' chiude.
    let stage = firstStage(present);
    let round = 1;
    const history = [`creato -> ${stage} (giro ${round})`];
    const advanceAs = (member) => {
        assert.equal(canAdvance({ isOwner: false, roleName: member.roleName, stage, presentStageKeys: present }), true,
            `${member.name} deve poter completare la fase ${stage}`);
        const to = nextStage(stage, present);
        history.push(`${member.name}: ${stage} -> ${to} (giro ${round})`);
        stage = to;
    };
    const wrongMember = fakeMembers[1];
    assert.equal(canAdvance({ isOwner: false, roleName: wrongMember.roleName, stage, presentStageKeys: present }), false,
        'il Copywriter finto non puo completare la fase Strategist');

    // Giro 1 completo fino a Mattia.
    fakeMembers.forEach(advanceAs);
    assert.equal(stage, 'owner');
    assert.equal(round, 1);

    // Mattia rimanda indietro: giro 2, riparte dallo Strategist.
    round += 1;
    stage = firstStage(present);
    history.push(`Mattia rimanda indietro -> ${stage} (giro ${round})`);
    assert.equal(stage, 'strategist');
    assert.equal(round, 2);

    // Giro 2 completo fino a Mattia, poi approvazione.
    fakeMembers.forEach(advanceAs);
    assert.equal(stage, 'owner');
    stage = 'approved';
    history.push(`Mattia approva -> ${stage} (giro ${round})`);
    assert.equal(effectiveStage(stage, present), 'approved');
    assert.deepEqual(history, [
        'creato -> strategist (giro 1)',
        'Finto Strategist: strategist -> copywriter (giro 1)',
        'Finto Copywriter: copywriter -> designer (giro 1)',
        'Finto Designer: designer -> social (giro 1)',
        'Finto Social Media Manager: social -> owner (giro 1)',
        'Mattia rimanda indietro -> strategist (giro 2)',
        'Finto Strategist: strategist -> copywriter (giro 2)',
        'Finto Copywriter: copywriter -> designer (giro 2)',
        'Finto Designer: designer -> social (giro 2)',
        'Finto Social Media Manager: social -> owner (giro 2)',
        'Mattia approva -> approved (giro 2)',
    ]);
});
