import { mayExplainRefusal } from "../core/clarification.js";
import { boundedInput, type Question } from "../security/clarification.js";

// Classify only questions about *existing* host eligibility. This is not a
// general access-answer policy. Permission requests, additional questions,
// ambiguous language or unknown causes must remain with the owner.
const availability = [
  /^(?:現(?:HEAD|コミット|SHA)|現在の(?:HEAD|コミット|SHA))の(?:CPU契約|Stage C)を(?:検証|実行)できるレビュー済み(?:の)?Windows(?:ホスト)?(?:環境)?はありますか[?？]$/u,
  /^Is (?:there a reviewed Windows host|a reviewed Windows host available) (?:for|to verify) (?:the )?(?:CPU contract|Stage C) (?:at|on|for) (?:the )?(?:current )?(?:HEAD|commit|SHA)\?$/iu,
];
export function asksHostEligibility(q:Question){
  if (q.review || (q.category!=="access"&&q.category!=="missing")) return false;
  const question=q.question.replace(/[ \t]+/g," ").trim();
  return availability.some(pattern=>pattern.test(question)) &&
    /(?:未レビュー|unreviewed)/iu.test(q.impact) && /(?:ハーネス|harness)/iu.test(q.impact) &&
    /(?:起動前|before launch|no windows launch)/iu.test(q.impact) &&
    !/(?:許可|権限|認証|承認|ログイン|approve|permission|credentials?|access|authorize)/iu.test(q.impact+" "+q.alternative);
}

export function explainCpuRefusal(q:Question, first:boolean, writer:boolean, live:boolean, rejected?:string[]){
  if (!mayExplainRefusal(first,asksHostEligibility(q),writer,live,!!rejected,
    rejected?.length===1&&rejected[0]==="tests/stage_c_pixel_layout_contract.cpp")) return;
  return {source:"Technical proxy: verified pre-launch CPU refusal", answer:boundedInput(
    "No. The configured Windows host rejected this commit before launch. The committed stage_c_pixel_layout_contract.cpp differs from the reviewed pin. No access change or alternate host is offered. Retain the failed receipt and do not retry this SHA. Keep the reviewed pixel contract intact. Preserve the new coverage in a separate regression test without weakening any checks. Only a new corrected clean commit can request fresh Stage C evidence through normal gates. If a protected change is essential, leave the check unmet and ask for review. Not approval or a test result.")};
}
