import { ruleIds, type RuleId } from "./policy.js";
type RuleCounts = {
  claims: number;
  unchecked: number;
  valid: number;
  confirmed: number;
};
export const emptyCoverage = () => ({
  documents: 0,
  skippedDocuments: 0,
  claims: 0,
  unchecked: 0,
  rules: Object.fromEntries(
    ruleIds.map((id) => [
      id,
      { claims: 0, unchecked: 0, valid: 0, confirmed: 0 },
    ]),
  ) as Record<RuleId, RuleCounts>,
});
