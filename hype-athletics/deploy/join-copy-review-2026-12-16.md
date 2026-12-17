# /join/ new customer-facing copy for General Counsel (2026-12-16, plan prep/64)

## Round 2: General Counsel's fixes, as built (this section replaces any earlier wording below)
- Consent checkbox, word for word and never pre-ticked: "I am 18 or older and agree to the key terms above, including that HYPE will charge my payment method as shown until I cancel."
- The Key terms box, in this order (only the lines that apply are shown):
  1. "Due today: [amount] ([ABC down-payment line names, lowercased, joined with +])", e.g. "Due today: $118 (enrollment fee + first month dues)."
  2. "First monthly payment on [ABC first due date]."
  3. "[N] months at [amount] a month." / "Month to month at [amount] a month until you cancel." / "Covers [N] months." (pay in full)
  4. "[Amount] yearly fee each [date] while you're a member."
  5. "Month to month after that, at [ABC renewal amount] a month, until you cancel." (12-month plans)
  6. Pay in full: "Your membership ends after [N] months unless you renew." If ABC ever gives a renewal amount, the line becomes "After [N] months, it goes month to month at [amount] a month until you cancel."
  7. "[Add-on]: [amount] a month until you cancel, billed separately." or "[Add-on]: [amount] one time, billed separately."
  8. [HYPE's cancel wording, only once it is set in src/data/site.ts joinCancelPolicy. Empty now, so it is not shown.]
- The card under the payment options uses the same end-of-term lines: "After [N] months, it goes month to month at [amount] a month until you cancel." / "Billed month to month until you cancel." / "Your membership ends after [N] months unless you renew." The fee line reads "Plus [amount] yearly fee each [date] while you're a member".
- Trust line: "Next you'll pay on HYPE's payment page, run by ABC Financial. You'll review and confirm your payment there before you're charged."
- Welcome page: a cancel-wording slot under the front desk phone, shown only once joinCancelPolicy is set.
- A 12-month plan with no ABC renewal amount is not offered online, and the server refuses it.
- "Save [amount]" is shown only if the like-for-like check passes:
  - both plans cover the same number of months and carry the same fees;
  - each of ABC's totals adds up from its own lines: due today, plus every counted monthly payment, plus fees.
  - Example, DH Couple: $118 + 11 × $69 + $40 = $917, against $739 + $40 = $779. Both include the $49 enrollment fee and the $40 fee, so the saving is $138.

## Round 6: counsel final wording, as built. Replaces earlier rounds where they differ.
- Yearly fee, 12-month and month-to-month plans: "$40 yearly fee each January 1, while you’re a member." Always January 1 (ABC's date; ABC is the source of truth for fees and dates). The join-month rule and June 1 are gone.
- Cancel line, every plan, in the key terms and on the welcome page, always shown: "To cancel, give 30 days’ written notice to the club, or fill out the cancellation form at the front desk." No email route; JOIN_CANCEL_EMAIL is removed.
- Launch guard: the sign-up step answers 409 needs_staff until JOIN_AGREEMENT_URL (https) is set. HYPE's attorney is writing the online agreement. The cancel-email requirement is gone.
- Pay in full is hidden online, and the server refuses it, until a test join in ABC shows whether a second $40 is charged. One switch turns it back on: JOIN_PIF_ENABLED="true" (off now). Its wording from Round 5 is unchanged for when it returns.
- Unchanged: the 3-day cancel line, the 50% early-end line on 12-month plans, the consent checkbox (R6), and R3 to R7.
- Not changed, for Jamal: the New Year offer's fine print (server/abc.js, off) still quotes the flyer: "All memberships carry a $40 annual maintenance fee, due June 1."

## Round 5: counsel round 3, as built. Replaces earlier rounds where they differ.
- Pay in full, on the card and in the key terms: "After 12 months, it continues month to month at $[X] a month on the same card, until you cancel. No refund after the 3-day cancel period."
  - $[X] is ABC's month-to-month monthly price for the same group (DH Just me: $40).
  - If a group has no month-to-month plan, pay in full is not offered, and the server refuses it.
- The checkbox for every plan, pay in full included: "I am 18 or older and agree to the key terms above and the membership agreement, including that HYPE will charge my payment method as shown until I cancel." (R5 is withdrawn.)
- Key terms, every plan: "You can cancel within 3 business days of signing for a full refund."
- Key terms, 12-month plans only: "Ending the 12 months early costs 50% of your remaining dues."
- Cancel line, in the key terms and on the welcome page: "To cancel, email [cancel email] or fill out the form at the front desk. Cancelling takes 30 days' notice." It shows only when the Cloudflare setting JOIN_CANCEL_EMAIL is set, which is empty now.
- Agreement link: "Read the full membership agreement" under the key terms. It shows only when JOIN_AGREEMENT_URL (https) is set, which is empty now.
- Launch guard: the sign-up step answers 409 needs_staff unless both JOIN_CANCEL_EMAIL and JOIN_AGREEMENT_URL are set.
- The yearly fee date still follows the join month: "each June 1" for December to April joins, "each January 1" for May to November joins.

## Round 4: counsel round 2 (R3 to R7), as built. Replaces Round 3 where they differ.
- Due today, with amounts from ABC's own lines:
  - "Due today: $118 ($49 enrollment fee, $69 first month)."
  - Pay in full: "Due today: $489 ($49 enrollment fee, $400 for 12 months, $40 yearly fee)."
- "Next payment: $69 on Jan 16, then every month." (replaces "First monthly payment on …")
- Pay in full:
  - "Includes your $40 yearly fee." with no next-fee date.
  - ABC's separate yearly-fee entry is not shown, and there is no June 1 override.
  - "Save $X" is not shown when a plan carries the yearly fee twice (in today's payment and as a club fee), because the comparison is then not like for like.
- Checkbox:
  - Pay in full: "I am 18 or older and agree to the key terms above and the membership agreement, including the payment of $[due today] today."
  - Anything billed after today (including pay in full with a monthly add-on): "I am 18 or older and agree to the key terms above and the membership agreement, including that HYPE will charge my payment method as shown until I cancel."
- The agreement panel text for one 12-month plan and one pay-in-full plan is in deploy/join-agreement-text-2026-12-16.md.
- 12-month and month-to-month plans keep "June 1" on the test site by instruction. It must match ABC before going live.

## Round 3: pay in full (superseded by Round 4)
- Due today names ABC's lines in plain words: "Paid In Full Dues" becomes "12 months of dues", and "PIF Annual Fee" becomes "first yearly fee". Example: "Due today: $X (enrollment fee + 12 months of dues + first yearly fee)." The order summary uses the same names, capitalized.
- When the first yearly fee is part of today's payment, the fee line reads: "$40 yearly fee, next due June 1, then each June 1 while you're a member." On the card it is labeled "Then". Every other plan keeps "$40 yearly fee each June 1 while you're a member."
- The fee date is always the flyer's June 1 (Jamal: the flyer wins over ABC's date). A raw ABC date is never shown for the yearly fee.
- The consent label is unchanged and still says "until I cancel". A pay-in-full version will come from General Counsel.

## Round 1

Test site only. Nothing here is live. Every [amount], [date] and [N] is filled from the ABC plan at run time and is never typed in by hand.

1. Progress bar labels: "Membership", "Your info", "Payment".
2. Step 1 button and the phone sticky-bar button: "Next: your info".
3. Ways to pay are rows in one card. Each row has a name ("12-month membership", "Month to month", "Pay in full") and a price ("[amount]/mo" or "[amount] once"). Row tags:
   - "12-month commitment"
   - "Save [amount]" (pay in full: ABC's 12-month total minus ABC's pay-in-full total, shown only if positive)
   - "+[amount] to start" and "+[amount] a month" (month to month compared with the 12-month plan, from ABC)
4. Schedule under the rows:
   - "Today [amount]"
   - "Then [amount] a month from [ABC first due date]", or "Covers [N] months" for pay in full
   - "Plus [amount] yearly fee each [ABC fee date, e.g. June 1]"
   - "After [N] months, it goes month to month at [ABC renewal amount] a month." (12-month plan, only when ABC gives a renewal amount)
   - "Billed month to month." (month-to-month plan)
5. Below the card: the heading "At HYPE [gym]" with the gym's first three highlights, copied word for word from the site's own location data (src/data/site.ts):
   - Dearborn Heights: "Eight basketball courts and an indoor track", "Indoor turf soccer complex", "Co-ed gym and women-only gym"
   - Wayne: "Basketball and volleyball courts", "Fitness floor and weight room", "Indoor track"
6. Step 2 heading "Your info" and the line under it: "Your name as it appears on your photo ID." This replaces "Use your name exactly as it appears on the card you'll pay with."
7. The second phone box is gone. When ABC requires a home number, the mobile number fills it, because ABC's API describes homePhone as "The primary phone number for the member".
8. Key terms box above the unticked consent box, titled "Key terms". It shows whichever of these lines apply:
   - "[N] months at [amount] a month."
   - "Month to month at [amount] a month."
   - "One payment of [amount] covers [N] months."
   - "[Amount] yearly fee each [date]."
   - "Month to month after that, at [ABC renewal amount] a month."
   - "[Add-on name]: [amount] a month, billed separately." or "[Add-on name]: [amount] one time, billed separately."
9. Trust line above the button: "Next you'll pay on HYPE's secure ABC Financial page. Nothing is charged until you confirm there."
10. Phone sticky bar: "Due today [amount]" plus a "See details" / "Hide details" link.
11. Welcome page:
    - "Welcome to HYPE, [first name]!"
    - "You're a member of HYPE [gym]. Your agreement is on its way to your email."
    - "Paid today [amount]"
    - "Next charge [amount] on [ABC date]"
    - "Front desk: [phone]"
    - "Bring a photo ID on your first visit and the front desk will get you set up."

No cancel wording was added. HYPE's in-club plans carry no agreement text in ABC, and ABC's online cancel policy call returns "No recurring service online cancel policy found for club" (research/abc-access-probe-2026-12-15.json). A cancel line can go in only once HYPE's own agreement wording is supplied.

Points for counsel to check:
- "Your agreement is on its way to your email" assumes ABC emails the agreement. The site already tells people "Your agreement and receipt go here".
- "Nothing is charged until you confirm there" describes ABC's Pay Page, where the charge happens only when the person submits.
