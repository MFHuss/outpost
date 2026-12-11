# Vendor management policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Outpost knows which outside companies hold or process its data, has checked that they protect it, has agreed terms with them, and can live without each one if it fails.

## Scope

Every vendor that stores, processes or can access Outpost's personal or restricted data, or whose failure would stop the service. Tools that touch no data (a font foundry, a design tool with only mockups) are out of scope.

## Tiers

| Tier | Meaning | Before use | Each year |
|---|---|---|---|
| 1 Critical | Holds personal or restricted data, or the service stops without it | Security review: SOC 2 Type II or ISO 27001 report (or equivalent), data processing terms, where the data is processed, breach notice terms, exit plan | Read the latest report and its exceptions; check the terms and sub-processor list; record in the register |
| 2 Important | Gets limited personal data (for example an email address) or supports operations | Check the security page and data processing terms | Confirm still needed and terms unchanged |
| 3 Low | No personal data | Note it in the register | Confirm still needed |

## Policy

1. **Register first.** No vendor gets Outpost data before it is in the [vendor register](../vendor-register.md) with its tier, purpose, the data it gets, where it processes it, and an owner.
2. **Minimum data.** Each vendor gets only what its function needs; the register says what that is. For example, Google Places receives search text, never user identities.
3. **Terms.** Tier 1 and 2 vendors have data processing terms that cover confidentiality, security measures, breach notice to Outpost, sub-processors, deletion at the end, and cross-border transfer where data leaves Canada. Most are click-through terms accepted in the vendor's console; save a dated copy (SOC-ORG-06).
4. **Cross-border transfers.** Where personal information is processed outside Canada (most US vendors), the privacy notice says so, as PIPEDA expects (UNVERIFIED), and the vendor is still held to comparable protection by contract. Data that can stay in Canada does (AWS `ca-west-1`).
5. **Their reports.** For tier 1 vendors, read the SOC 2 report's exceptions and complementary user entity controls (the things the vendor expects Outpost to do), and note in the register which Outpost control covers each relevant one.
6. **Access.** Vendor accounts follow the [access control policy](access-control.md): named accounts, MFA, quarterly review.
7. **Exit.** For each tier 1 vendor the register notes how Outpost would leave (data export, replacement).
8. **Changes.** A new vendor, or a vendor getting a new kind of data, goes through a pull request that updates the register and, if needed, the privacy notice.

## Related

[Vendor register](../vendor-register.md); [data classification](data-classification-and-retention.md); control matrix rows CC9.2, P6.1, P6.4, P6.5.
