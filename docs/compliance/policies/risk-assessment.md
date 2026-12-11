# Risk assessment policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Outpost decides where to spend its limited security effort by writing down what could go wrong, how likely and how bad it would be, and what is being done about it.

## Policy

1. **The [risk register](../risk-register.md)** lists each risk to the objectives in the [information security policy](information-security.md#objectives): security, availability, confidentiality, privacy, and the business itself (fraud, vendor failure, legal).
2. **Scoring.** Likelihood and impact, each 1 to 5; the score is their product.
   - Likelihood: 1 rare (less than once in 10 years), 2 unlikely, 3 possible (about once in 3 years), 4 likely (yearly), 5 almost certain.
   - Impact: 1 negligible, 2 minor (a few people inconvenienced), 3 moderate (personal data of some people exposed, or a day's outage), 4 major (restricted data exposed, a reportable breach, or a week's outage), 5 severe (someone harmed, the business at risk).
3. **Treatment.** Each risk is treated (controls listed), transferred (insurance, a vendor), avoided (do not build it), or accepted. Scores of 15 and above cannot be accepted without a plan and a date; scores of 10 to 14 need the owner's written acceptance with a review date.
4. **When.** The whole register is reviewed yearly, and a risk is added or rescored when: a new feature handles new kinds of data or money; a new vendor arrives; an incident happens; a security review or penetration test reports; the law changes.
5. **Inputs.** Security reviews and penetration tests, the threat review in each feature's pull request or ADR, scan results, incidents, vendor reports, and the [gaps](../gaps.md).
6. **Fraud** is part of the register: account takeover, fake events or hosts, payment and payout fraud, refund abuse, and staff misuse of access.
7. **Record.** The register's git history is the record of each review. The yearly review adds a dated line at the top of the register.

## Related

[Risk register](../risk-register.md); control matrix rows CC3.1 to CC3.4, CC5.1, CC9.1.
