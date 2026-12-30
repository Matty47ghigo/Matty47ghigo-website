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
