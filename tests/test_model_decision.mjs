import assert from 'node:assert/strict';
import { bestDecision } from '../docs/assets/js/model-decision.js';
const finding=score=>({scores:{roi:score},best_model:'roi',negative_class:'No',positive_class:'Yes',threshold:0.5});
for(const [score,label,p] of [[0,'No',1],[1,'Yes',1],[0.5,'Yes',0.5],[0.499,'No',0.501]]){const result=bestDecision(finding(score));assert.equal(result.label,label);assert.ok(Math.abs(result.predictedClassProbability-p)<1e-12);}
assert.equal(bestDecision(finding(null)),null);assert.equal(bestDecision(finding(undefined)),null);
console.log('PASS selected-class probability, boundaries and missing scores');
