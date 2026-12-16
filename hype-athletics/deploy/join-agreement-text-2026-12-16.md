# /join/ "Membership agreement / Read the full terms" panel: exact text shown (for General Counsel, 2026-12-16)

## How the panel decides what to show (src/pages/join.astro loadTerms, server/join.js "terms")
- The page asks the server for the plan's agreement text. The server reads ABC's `agreementTerms` field for that plan (GET /clubs/plans/{planId}), decodes it from base64, and returns it as HTML.
- If ABC has text, the panel shows that HTML exactly as ABC sends it, in a sandboxed frame (no scripts, no forms). We write none of it.
- If ABC has no text, the panel shows the plan's own facts from ABC plus a link to HYPE's policies page (below). Every plan in the 2026-12-16 in-club pull has no `agreementTerms` field: the 12-month, month-to-month and pay-in-full plans for Couple, Family and Wayne Individual. So for those plans the panel shows the facts below.
- One exception: DH "individual - 12 Month Term" (plan 52148a47) does carry ABC agreement text, about 900 base64 characters. The saved copy begins with an `<img>` tag pointing at images.abcfinancial.com. I can't decode it in this session, so I have NOT quoted it here. Please pull GET /api/join/terms?club=9554&plan=52148a47fd584eebb15e7406b05cacd5 on the test site, or decode `agreementTerms` from research/abc-dh-plans-52148a47-29174b88-2026-12-16.json, and send counsel that text word for word.

## 1. A 12-month plan: Dearborn Heights Couple, 12 Months Term (plan from the 2026-12-16 pull)
ABC data: due today $118 (Enrollment Fee $49, First Month Dues $69); then 11 payments of $69 from 01/16/2027; ABC fee "Enhancement Fee - January 1", $40; renewal "Auto Renew to Open", $69 a month.

Panel text, as rendered:

> **Your membership terms**
> - $118 today, then 11 monthly payments of $69.
> - Term: 12 months.
> - Annual maintenance fee: $40, due June 1.
> - After the term: $69 a month.
>
> Membership rules and policies: HYPE policies (link to /policies-2/)

Note: "Annual maintenance fee … due June 1" is the flyer's name and date, not ABC's "Enhancement Fee - January 1". This is kept on the test site by instruction and must match ABC before going live.

## 2. A pay-in-full plan: Wayne Only Individual - PIF (plan d678bbe4525c438d84f1841fd2b48f1c)
ABC data: one payment of $389 today (Enrollment Fee $49, Paid In Full Dues $300, PIF Annual Fee $40); term 12 months; ABC also lists a club fee "Enhancement Fee - January 1", $40; renewal term "None", with no amount.

Panel text, as rendered:

> **Your membership terms**
> - One payment of $389 covers 12 months.
> - Includes your $40 yearly fee.
>
> Membership rules and policies: HYPE policies (link to /policies-2/)

Notes:
- ABC's separate $40 club fee is not shown for pay in full, because a $40 yearly fee is already in today's payment. Per counsel, nothing more is said until HYPE confirms what ABC actually charges.
- Before this commit, an "After the term:" line with no amount could appear when ABC's renewal had no amount. That line now only appears when ABC gives an amount.
- The Key terms box above the checkbox, which is separate from this panel, adds "Your membership ends after 12 months unless you renew."

## Not in the panel
- No cancellation wording. HYPE has not supplied it, and ABC has none for these plans.
- No text written by us beyond the facts lines above and the "Membership rules and policies" link.
