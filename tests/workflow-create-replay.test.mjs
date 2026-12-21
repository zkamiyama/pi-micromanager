import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { WorkflowStore } from '../dist/core/store.js';

const original = {
  id: 'project', title: 'Build API', maxQcRounds: 2, permissions: { default: 'ask' },
  maxParallelByRole: { implementer: 1, reviewer: 1, architect: 1, planner: 1 },
  tasks: [
    { id: 'api', kind: 'implementation', role: 'implementer', title: 'Build', dependsOn: [] },
    // A user may supply diagnostic nodes with names like those the engine generates.
    { id: 'diag-user-risk', kind: 'diagnosis', role: 'architect', title: 'Review', dependsOn: [] },
    { id: 'synthesis-user', kind: 'synthesis', role: 'planner', title: 'Summary', dependsOn: [] },
  ],
};
const sha = 'a'.repeat(40);

for (const legacy of [false, true]) test('creation replay preserves an expanded ' +
  (legacy ? 'legacy' : 'new') + ' workflow across restarts', () => {
  const root = mkdtempSync(join(tmpdir(), 'mm-create-'));
  const path = join(root, 'workflow.sqlite');
  let store = new WorkflowStore(path);
  const create = (definition = original) => store.create('p', 'w', definition);
  const other = { ...original, title: 'Separate workspace' };
  let w;
  const act = action => {
    w = store.act('p', 'w', original.id, w.revision, 'step-' + w.revision, action);
  };
  const reject = definition => assert.throws(() => create(definition), { code: 'already_exists' });
  try {
    w = create();
    store.create('p', 'other', other);
    act({ type: 'arm_diagnosis', targetTaskId: 'api', amendmentId: 'review', afterQcRunId: 'next',
      agents: [{ id: 'risk', title: 'Audit', role: 'architect', model: 'example/model' }] });
    act({ type: 'start', taskId: 'api' });
    act({ type: 'implementation_finished', taskId: 'api', headSha: sha, criteriaRevision: 0, testsPassed: true });
    act({ type: 'qc_finalized', taskId: 'api', headSha: sha, criteriaRevision: 0,
      attempt: 1, runId: 'qc-api-1', verdict: 'pass' });
    store.close();
    store = undefined;
    if (legacy) {
      const db = new DatabaseSync(path);
      try { db.exec('DELETE FROM command_receipts WHERE applied_revision = 0'); }
      finally { db.close(); }
    }

    store = new WorkflowStore(path);
    assert.deepEqual(create(), w);
    assert.equal(store.create('p', 'other', other).revision, 0);
    assert.equal(w.tasks.api.status, 'held');
    assert.equal(store.wasApplied('p', 'w', original.id, '@create'), !legacy);
    assert.throws(() => store.act('p', 'w', original.id, w.revision, '@create',
      { type: 'start', taskId: 'diag-user-risk' }), { code: 'invalid_command_id' });
    reject(w.definition);
    reject({ ...original, tasks: original.tasks.slice(0, 1) });
    reject({ ...original, permissions: { default: 'allow' } });
    reject({ ...original, tasks: original.tasks.map(t => ({ ...t, title: 'Changed' })) });
    assert.deepEqual(store.get('p', 'w', original.id), w);

    for (const taskId of ['diag-review-risk', 'synthesis-review', 'diag-user-risk', 'synthesis-user']) {
      act({ type: 'start', taskId });
      act({ type: 'complete', taskId });
    }
    act({ type: 'resume_after_diagnosis', amendmentId: 'review', decision: 'accept_pass' });
    act({ type: 'prepare_final_integration' });
    assert.deepEqual(create(), w);
    assert.equal(w.tasks['mm-final-integration'].status, 'ready');
    assert.equal(store.wasApplied('p', 'w', original.id, 'step-0'), true);
    if (legacy) {
      const damaged = new DatabaseSync(path);
      try {
        delete w.tasks['diag-review-risk'].parentTaskId;
        damaged.prepare('UPDATE workflows SET state_json = ? WHERE revision > 0').run(JSON.stringify(w));
      } finally { damaged.close(); }
      reject(original);
    }
  } finally {
    if (store) store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
