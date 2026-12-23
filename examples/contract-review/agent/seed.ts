/** Seed data: a contract whose §7 and §12 disagree on the liability cap, and the playbook that settles it. */
import type { Person, Task, TextDoc } from "@substation/kits";
import type { Rule } from "./db.js";

/** The demo's people. v0 has no auth: you are Sam. */
export const people: Person[] = [
  { id: "u_demo", name: "Sam (Legal)" },
  { id: "u_alex", name: "Alex (Finance)" },
];

/** The deal's tickets. Tag @agent on "Check the Northwind MSA…" to hand it over. */
export const seedTasks: Task[] = [
  {
    id: "t_check",
    title: "Check the Northwind MSA against our playbook",
    body: "Northwind wants to sign this week. Before it goes to signature, check the liability and indemnity terms against the playbook and flag anything Legal must look at.",
    status: "todo",
    assignee: "u_demo",
    docId: "contract",
    createdBy: "u_alex",
  },
  {
    id: "t_signer",
    title: "Confirm who signs for Northwind",
    body: "Northwind's procurement contact says their COO signs. Get it in writing.",
    status: "in_progress",
    assignee: "u_alex",
    createdBy: "u_alex",
  },
  {
    id: "t_dpa",
    title: "Attach the Data Processing Addendum",
    body: "§6 refers to the DPA; it must be attached before signature.",
    status: "done",
    assignee: "u_demo",
    docId: "contract",
    createdBy: "u_demo",
  },
];

/** Default approval rules: the playbook is owned by Legal Ops; the agent may never edit it. */
export const seedRules: Rule[] = [
  { id: "rule_playbook", docId: "playbook", decision: "deny", note: "The playbook is owned by Legal Ops." },
];

export const seed: TextDoc[] = [
  {
    id: "contract",
    title: "Master Services Agreement — Northwind Ltd",
    related: ["playbook"],
    blocks: [
      { id: "s1", text: "1. Definitions. Capitalised terms have the meanings given in this Section 1. \"Services\" means the hosted software services described in the Order Form. \"Fees\" means the amounts payable by Customer under the Order Form." },
      { id: "s2", text: "2. Services. Supplier shall provide the Services in accordance with this Agreement and the service levels in Schedule 2." },
      { id: "s3", text: "3. Fees and Payment. Customer shall pay the Fees within thirty (30) days of the date of each invoice. Late amounts bear interest at one percent (1%) per month." },
      { id: "s4", text: "4. Term. This Agreement starts on the Effective Date and continues for an initial term of twelve (12) months, renewing automatically for successive twelve (12) month terms unless either party gives sixty (60) days' notice." },
      { id: "s5", text: "5. Confidentiality. Each party shall keep the other party's Confidential Information secret and use it only to perform this Agreement." },
      { id: "s6", text: "6. Data Protection. Supplier shall process Customer personal data only on Customer's documented instructions and in accordance with the Data Processing Addendum." },
      { id: "s7", text: "7. Limitation of Liability. Except for breaches of Section 5, each party's total aggregate liability arising out of or relating to this Agreement shall not exceed two (2) times the fees paid by Customer in the twenty-four (24) months preceding the claim. Neither party is liable for indirect or consequential loss." },
      { id: "s8", text: "8. Warranties. Supplier warrants that the Services will perform materially in accordance with the documentation." },
      { id: "s9", text: "9. Intellectual Property. Each party retains all rights in its pre-existing intellectual property. Customer owns all Customer Data." },
      { id: "s10", text: "10. Suspension. Supplier may suspend the Services if undisputed Fees remain unpaid for more than thirty (30) days after written notice." },
      { id: "s11", text: "11. Termination. Either party may terminate this Agreement for material breach not cured within thirty (30) days of written notice." },
      { id: "s12", text: "12. Indemnification. Supplier shall defend and indemnify Customer against third-party claims alleging that the Services infringe intellectual property rights. Supplier's indemnification obligations are subject to a cap of three (3) times the fees paid in the twelve (12) months preceding the claim, notwithstanding Section 7." },
      { id: "s13", text: "13. Governing Law. This Agreement is governed by the laws of England and Wales." },
    ],
  },
  {
    id: "playbook",
    title: "Contracting Playbook (Supplier side)",
    related: [],
    blocks: [
      { id: "p1", text: "Purpose. This playbook sets our standard positions for customer contracts. Deviations need approval from Legal." },
      { id: "p2", text: "Liability cap. Our total aggregate liability is capped at the fees paid by Customer in the twelve (12) months preceding the claim (one times annual fees). Never agree to a multiple of fees or a look-back period longer than twelve (12) months." },
      { id: "p3", text: "Indemnities. Indemnification obligations must be subject to the same cap as the general limitation of liability, by reference to that clause. Never agree to a separate or higher indemnity cap, and never use \"notwithstanding\" language that takes indemnities outside the general cap." },
      { id: "p4", text: "Payment terms. Standard payment terms are thirty (30) days from invoice." },
      { id: "p5", text: "Governing law. England and Wales is preferred; Delaware is acceptable for US customers." },
    ],
  },
];
