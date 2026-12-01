export function bestDecision(finding) {
  const score=finding.scores[finding.best_model];
  if(!Number.isFinite(score))return null;
  const positive=score >= (finding.threshold ?? 0.5);
  return {label:positive?finding.positive_class:finding.negative_class, predictedClassProbability:positive?score:1-score};
}
