# Runbook: breach notification (PIPEDA and Alberta PIPA)

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Next review: 2027-06-11.*

> **Not legal advice.** The legal summary below is from general knowledge and is **UNVERIFIED** against the statutes, regulations and the commissioners' current guidance. Before the first real use, have a privacy lawyer confirm it, and check the commissioners' websites for the current report forms. When a real breach happens, call a lawyer early.

Use this with the [incident response policy](../policies/incident-response.md) whenever personal information may have been lost, accessed or disclosed without authority, including by mistake (an email to the wrong person, a public bucket, a bug that showed one person's data to another) and including breaches at a vendor that holds Outpost data.

## The law in short (UNVERIFIED)

**PIPEDA** (federal; applies to Outpost's commercial activity, and to personal information that crosses provincial or national borders):
- A "breach of security safeguards" is a loss of, unauthorised access to, or unauthorised disclosure of personal information resulting from a breach of an organisation's safeguards, or from a failure to establish them.
- If it is reasonable to believe the breach creates a **real risk of significant harm (RROSH)** to an individual, the organisation must, **as soon as feasible** after deciding a breach occurred:
  1. report it to the **Office of the Privacy Commissioner of Canada (OPC)**;
  2. **notify the affected individuals**;
  3. notify any other organisation or government body that may be able to reduce the risk of harm (for example a bank, or the police).
- **Every** breach of security safeguards involving personal information under Outpost's control must be **recorded**, whether or not it meets the RROSH threshold, and the record kept for **24 months** after the day the organisation decides the breach occurred, available to the OPC on request.
- "Significant harm" includes bodily harm, humiliation, damage to reputation or relationships, loss of employment, business or professional opportunities, financial loss, identity theft, a negative effect on a credit record, and damage to or loss of property.
- Knowingly failing to report, notify or keep records is an offence with fines up to C$100,000.

**Alberta PIPA** (applies to personal information Outpost, as an Alberta organisation, collects, uses or discloses in Alberta):
- If personal information under the organisation's control is lost, or accessed or disclosed without authority, and **a reasonable person would consider that there exists a real risk of significant harm** to an individual, the organisation must notify the **Office of the Information and Privacy Commissioner of Alberta (OIPC)** **without unreasonable delay**.
- The Alberta Commissioner may then **require the organisation to notify the affected individuals** (organisations commonly notify individuals directly at the same time, as PIPEDA requires anyway).
- Alberta's regulation sets what the notice to the Commissioner contains (similar to the OPC report below).

In practice, for an Alberta-based app with users in Alberta, **a breach that meets the threshold is reported to both commissioners**, and individuals are notified directly.

**Others to consider:** Quebec residents (Law 25 requires notifying Quebec's Commission d'accès à l'information and keeping a register; UNVERIFIED whether it applies), and contractual duties to partners or vendors.

## Step 1. Record (always, within 24 hours)

Open the breach record entry (below) as soon as personal information may be involved. Fill in what is known and keep updating it.

## Step 2. Assess the real risk of significant harm

Answer and write down:

1. **What information?** List the fields. Sensitivity rises with: sensitive interests (culture, faith, identity, language), a private home address, date of birth, precise or patterned location (which events someone attends and when), contact details combined with any of those, payment or identity documents, authentication secrets, anything about someone's safety (reports, blocks).
2. **Whose and how many?** Count the people; note anyone at heightened risk (someone who blocked another person; hosts whose home address is involved).
3. **Probability of misuse.** Was it accessed by someone with bad intent, or exposed but not shown to be accessed? Was it encrypted with a key that was not exposed? How long was it exposed? Has it been recovered or deleted? Is there evidence of misuse?
4. **Could harm be significant** for anyone, per the list above?

**Default to reporting** when restricted data (see [data classification](../policies/data-classification-and-retention.md)) was exposed to anyone outside Outpost's control and cannot be shown to be unreadable, or when any location or home address data was exposed. Record the reasoning either way.

## Step 3. Notify (as soon as feasible / without unreasonable delay)

If RROSH is met:

| Who | How | When |
|---|---|---|
| OPC (Canada) | The OPC's online breach report form (UNVERIFIED as to current form) | As soon as feasible after deciding a breach occurred; send what is known and update later |
| OIPC Alberta | The OIPC's breach notification form (UNVERIFIED) | Without unreasonable delay; same timing as the OPC |
| Affected people | Direct: email to the account address, plus an in-app notice. Indirect (a public notice) only where direct notice would cause further harm, is too costly, or contact details are unknown | As soon as feasible; do not wait for every detail |
| Others who can reduce harm | Phone or email (for example Stripe, a bank, police, a vendor) | As soon as useful |

**The report to the commissioners covers:** what happened and the cause if known; the date or period of the breach; the personal information involved; how many people (or an estimate); what Outpost has done to reduce harm and prevent recurrence; what people can do themselves; a contact who can answer questions; and the notices given to people.

### Notice to affected people

Plain language, no jargon, following the [copy rules](../../design/design-system.md) (no em dashes). Template:

> **Subject: Something happened to your Outpost information**
>
> Hi {first name},
>
> On {date}, we found that {what happened, one or two plain sentences}. This affected {what information about you}, from {date or period}.
>
> Here is what we have done: {containment and fixes}.
>
> Here is what you can do: {specific steps: for example, watch for emails pretending to be from Outpost; change your password on {service} if you reused it; tell us if you notice anything strange}.
>
> We have reported this to the Office of the Privacy Commissioner of Canada and the Office of the Information and Privacy Commissioner of Alberta. You have the right to complain to either office.
>
> We are sorry. If you have questions, reply to this email or write to {privacy contact}.
>
> {Name}, Privacy Officer, Outpost

## Step 4. After

- Keep the record updated through recovery and the post-incident review.
- Check whether the privacy notice, risk register or controls need changing, and raise tickets.

## Breach record

Kept for **at least 24 months** from the date the breach was determined (keep 36 to be safe), for **every** breach involving personal information, reported or not. Kept in the private store (never in this repository). One entry per breach:

| Field | Content |
|---|---|
| Reference | BR-yyyy-nn |
| Dates | When it happened (or period), when discovered, when determined to be a breach |
| Description | What happened and the cause |
| Personal information | Fields involved, and how many people |
| RROSH assessment | Answers to step 2, the decision, who decided, date |
| Notifications | To whom (OPC, OIPC Alberta, individuals, others), when, how, and copies |
| Steps taken | Containment, recovery and prevention |
| Review | Link to the post-incident review and tickets |
