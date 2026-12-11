# Policies

*As of 2026-12-11. All policies are drafts until Fahad approves them (SOC-ORG-01 in [gaps.md](../gaps.md)).*

A lean set for a team of one to five people. Each policy says what is actually done, names an owner, and is reviewed at least yearly or when something material changes (a new vendor, a new kind of data, an incident, a new person with access). The policies describe roles, not named people, apart from the owner; anything that names other people, contracts or legal advice is kept in the private repository.

To approve or review a policy: read it, change what is wrong, set **Approved** and **Next review** in its header and in the table below, and merge. The git history is the approval record.

| Policy | Owner | Status | Approved | Next review |
|---|---|---|---|---|
| [Information security](information-security.md) | Security and Privacy Officer | Draft | | 2027-12-11 |
| [Access control and access reviews](access-control.md) | Security and Privacy Officer | Draft | | 2027-12-11 |
| [Change management](change-management.md) | System owner | Draft | | 2027-12-11 |
| [Secure development](secure-development.md) | System owner | Draft | | 2027-12-11 |
| [Incident response](incident-response.md) (with the [breach notification runbook](../runbooks/breach-notification.md)) | Security and Privacy Officer | Draft | | 2027-06-11 |
| [Business continuity and disaster recovery](business-continuity.md) | System owner | Draft | | 2027-12-11 |
| [Backup and restore](backup-and-restore.md) | System owner | Draft | | 2027-12-11 |
| [Vendor management](vendor-management.md) (with the [vendor register](../vendor-register.md)) | Security and Privacy Officer | Draft | | 2027-12-11 |
| [Data classification and retention](data-classification-and-retention.md) | Security and Privacy Officer | Draft | | 2027-06-11 |
| [Risk assessment](risk-assessment.md) (with the [risk register](../risk-register.md)) | Security and Privacy Officer | Draft | | 2027-12-11 |
| [Logging and monitoring](logging-and-monitoring.md) | System owner | Draft | | 2027-12-11 |
| [Acceptable use](acceptable-use.md) | Security and Privacy Officer | Draft | | 2027-12-11 |

Incident response and data retention are reviewed after six months because they depend on decisions still open (an on-call tool, OQ-5 retention periods).

## Roles used in the policies

Defined in [information security](information-security.md#roles). As of 2026-12-11 Fahad holds every role. The policies note where one person holding several roles weakens a control and what compensates.
